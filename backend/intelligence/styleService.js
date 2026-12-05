import crypto from "node:crypto";
import { astWorkerPool } from "./astWorkerPool.js";
import { sniffConfigFiles } from "./configSniffer.js";
import { sampleStratifiedFiles } from "./fileSampler.js";
import { extractStyleProfile } from "./styleExtractor.js";
import { DependencyGraph, projectGraphKey, projectGraphs } from "./dependencyGraph.js";
import { isSensitiveFile } from "./secretScrubber.js";

function sha256(content = "") {
  return crypto.createHash("sha256").update(content).digest("hex");
}

export class StyleService {
  constructor({ projectsCollection, filesCollection, io, generateStyle }) {
    this.projectsCollection = projectsCollection;
    this.filesCollection = filesCollection;
    this.io = io;
    this.generateStyle = generateStyle;
    // In-memory cache of AST nodes per project: projectId -> Map(filePath -> astResult)
    this.projectAstCache = new Map();
    this.projectJobs = new Map();
  }

  async getStyleProfile(projectId, ownerId) {
    const project = await this.projectsCollection.findOne(
      { id: projectId, ownerId },
      { projection: { _id: 0, styleProfile: 1, name: 1 } }
    );
    if (!project) return null;

    const baseProfile = project.styleProfile || {
      status: "idle",
      updatedAt: null,
      conventions: {},
      exemplars: [],
      userOverrides: {}
    };

    // Apply userOverrides on top of conventions for consumption
    const effectiveConventions = {
      ...(baseProfile.conventions || {}),
      ...(baseProfile.userOverrides || {})
    };

    return {
      ...baseProfile,
      effectiveConventions
    };
  }

  async updateOverrides(projectId, ownerId, overrides = {}) {
    const now = new Date().toISOString();
    await this.projectsCollection.updateOne(
      { id: projectId, ownerId },
      {
        $set: {
          "styleProfile.userOverrides": overrides,
          "styleProfile.updatedAt": now
        }
      }
    );

    // Sync to workspace .ninjaclaw/style-profile.json
    await this.exportStyleProfileFile(projectId, ownerId);

    if (this.io) {
      this.io.to(ownerId).emit("style:updated", {
        projectId,
        event: "STYLE_OVERRIDES_SAVED",
        status: "ready"
      });
    }

    return this.getStyleProfile(projectId, ownerId);
  }

  enqueueProjectJob(key, task) {
    const previous = this.projectJobs.get(key) ?? Promise.resolve();
    const job = previous.catch(() => {}).then(task);
    this.projectJobs.set(key, job);
    return job.finally(() => {
      if (this.projectJobs.get(key) === job) this.projectJobs.delete(key);
    });
  }

  async loadProjectContext(projectId, ownerId, key) {
    const files = (await this.filesCollection.find(
      { projectId, ownerId }, { projection: { _id: 0, path: 1, content: 1, language: 1 } }
    ).toArray()).filter((file) => typeof file.content === "string" && !isSensitiveFile(file.path) &&
      !file.path.split("/").some((part) => ["node_modules", ".git", "dist", ".ninjaclaw"].includes(part)));

    const previous = this.projectAstCache.get(key) ?? new Map();
    const current = new Map();
    let changedFiles = 0;
    for (const file of files) {
      const hash = sha256(file.content);
      const cached = previous.get(file.path);
      if (cached?.ast && cached.hash === hash && cached.language === file.language) {
        current.set(file.path, cached);
      } else {
        const ast = await astWorkerPool.parseFile(file.path, file.content, file.language).catch((error) => {
          console.error("[AST indexing]", error.message);
          return null;
        });
        current.set(file.path, { hash, language: file.language, ast });
        changedFiles++;
      }
    }
    this.projectAstCache.set(key, current);
    const allParsedFiles = Array.from(current.values(), (entry) => entry.ast).filter((ast) => ast && !ast.error);
    if (changedFiles || current.size !== previous.size || !projectGraphs.has(key)) {
      const graph = new DependencyGraph();
      graph.updateProjectFiles(allParsedFiles);
      projectGraphs.set(key, graph);
    }
    const currentHashes = Object.fromEntries(Array.from(current, ([filePath, entry]) => [filePath, entry.hash]));
    return { files, currentHashes, allParsedFiles, changedFiles };
  }

  hydrateProject(projectId, ownerId) {
    const key = projectGraphKey(ownerId, projectId);
    return this.enqueueProjectJob(key, () => this.loadProjectContext(projectId, ownerId, key));
  }

  indexProjectStyle(projectId, ownerId, forceReindex = false) {
    const key = projectGraphKey(ownerId, projectId);
    return this.enqueueProjectJob(key, () => this.indexStyle(projectId, ownerId, key, forceReindex));
  }

  async indexStyle(projectId, ownerId, key, forceReindex) {
    const project = await this.projectsCollection.findOne({ id: projectId, ownerId });
    if (!project) return null;

    const { files, currentHashes, allParsedFiles, changedFiles } = await this.loadProjectContext(projectId, ownerId, key);
    const previousHashes = project.styleProfile?.fileHashes ?? {};
    if (!forceReindex && project.styleProfile?.status === "ready" &&
        Object.keys(previousHashes).length === Object.keys(currentHashes).length &&
        Object.entries(currentHashes).every(([filePath, hash]) => previousHashes[filePath] === hash)) {
      return project.styleProfile;
    }
    // Set status to indexing
    await this.projectsCollection.updateOne(
      { id: projectId, ownerId },
      { $set: { "styleProfile.status": "indexing", "styleProfile.updatedAt": new Date().toISOString() } }
    );

    if (this.io) {
      this.io.to(ownerId).emit("style:progress", {
        projectId,
        event: "STYLE_INDEX_START",
        status: "indexing",
        totalFiles: files.length,
        changedFiles
      });
    }

    try {
      const allNodes = allParsedFiles.flatMap((file) => file.nodes);

      // 3. Tier 1: Deterministic Config Sniffing (Zero LLM Tokens)
      const configFacts = sniffConfigFiles(files);

      // 4. Tier 2: Stratified Sampling (10-15 high-centrality files across layers)
      const sampledFiles = sampleStratifiedFiles(allParsedFiles);

      // 5. LLM Synthesis with Gemini responseSchema & Golden Exemplars
      const extracted = await extractStyleProfile({
        configFacts,
        sampledFiles,
        allNodes,
        generate: this.generateStyle && ((prompt, config) => this.generateStyle({ projectId, ownerId, prompt, config }))
      });

      const updatedProfile = {
        status: "ready",
        lastIndexedCommit: null,
        updatedAt: new Date().toISOString(),
        fileHashes: currentHashes,
        conventions: extracted.conventions,
        exemplars: extracted.exemplars
      };

      const { matchedCount } = await this.projectsCollection.updateOne(
        { id: projectId, ownerId },
        { $set: Object.fromEntries(Object.entries(updatedProfile).map(([field, value]) => [`styleProfile.${field}`, value])) }
      );
      if (!matchedCount) return null;
      await this.exportStyleProfileFile(projectId, ownerId);
      // 8. WebSocket Event Broadcast
      if (this.io) {
        this.io.to(ownerId).emit("style:completed", {
          projectId,
          event: "STYLE_INDEX_COMPLETE",
          status: "ready",
          exemplarCount: extracted.exemplars.length
        });
      }

      return this.getStyleProfile(projectId, ownerId);
    } catch (err) {
      console.error(`[StyleService] Failed to index style for project ${projectId}:`, err);
      await this.projectsCollection.updateOne(
        { id: projectId, ownerId },
        { $set: { "styleProfile.status": "failed", "styleProfile.error": err.message } }
      );
      if (this.io) {
        this.io.to(ownerId).emit("style:failed", {
          projectId,
          event: "STYLE_INDEX_FAILED",
          status: "failed",
          error: err.message
        });
      }
      throw err;
    }
  }

  async exportStyleProfileFile(projectId, ownerId, profileData = null) {
    const profile = profileData || (await this.getStyleProfile(projectId, ownerId));
    if (!profile) return;

    const exportPayload = {
      $schema: "https://ninjaclaw.dev/schemas/style-profile.v1.json",
      generator: "NinjaClaw Codebase Style DNA Extractor",
      updatedAt: profile.updatedAt || new Date().toISOString(),
      conventions: profile.effectiveConventions || profile.conventions,
      exemplars: (profile.exemplars || []).map((e) => ({
        category: e.category,
        symbolPath: e.symbolPath,
        filePath: e.filePath
      }))
    };

    const filePath = ".ninjaclaw/style-profile.json";
    const content = JSON.stringify(exportPayload, null, 2);

    // Save into filesCollection
    await this.filesCollection.updateOne(
      { projectId, path: filePath },
      {
        $set: {
          ownerId,
          name: "style-profile.json",
          path: filePath,
          content,
          language: "json",
          updatedAt: new Date().toISOString()
        },
        $setOnInsert: {
          id: crypto.randomUUID(),
          projectId,
          createdAt: new Date().toISOString()
        }
      },
      { upsert: true }
    );
  }
}
