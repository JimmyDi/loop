import { getAgentDir } from "../../config";
import { knowledgeModel } from "../model-runtime";
import { KnowledgeLibrary } from "./library";
import { knowledgeLimits } from "./limits";
import { libraryFile } from "./store";
import { readPassage, retrieve } from "./retrieval";

export class KnowledgeManager {
  private readonly library: KnowledgeLibrary;
  constructor(
    private readonly session: string,
    private readonly agentDir = getAgentDir(),
  ) {
    this.library = new KnowledgeLibrary(agentDir);
  }

  sources() {
    return this.library.sources(this.session);
  }

  async search(query: string, signal = new AbortController().signal) {
    signal.throwIfAborted();
    if (!query.trim() || query.length > knowledgeLimits.queryCharacters)
      throw new Error("Invalid knowledge query");
    const sources = this.sources();
    if (!sources.length) return [];
    const model = knowledgeModel(this.agentDir);
    if (!model) throw new Error("Knowledge models unavailable. Install them from Knowledge.");
    if (sources.some((source) => source.embedding?.failed))
      throw new Error("Knowledge indexing failed. Retry the source.");
    if (sources.some((source) => !source.ready))
      throw new Error("Knowledge indexing in progress. Retry when ready.");
    return retrieve(libraryFile(this.agentDir), this.session, query, model, signal);
  }

  read(id: string) {
    const model = knowledgeModel(this.agentDir);
    if (!model || !this.session || !id) return;
    return readPassage(libraryFile(this.agentDir), this.session, id, model.id);
  }
}
