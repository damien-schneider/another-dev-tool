import type { AgentAnswerMeta, AgentPart } from "./agent-ipc-types";
import type { CodeSelection } from "./review-ipc-types";

/** Mirrors explain::Level */
export type ExplainLevel = "gist" | "brief" | "standard" | "detailed" | "deep";

/** Mirrors db::explain_repo::RecentProject */
export interface ExplainRecentProject {
  path: string;
  updatedAt: number;
}

/** Mirrors db::explain_repo::StoredMessage */
export interface ExplainStoredMessage {
  id: number;
  role: "you" | "agent";
  text: string;
  parts: AgentPart[];
  meta: AgentAnswerMeta | null;
  /** Lines of a pull request the question was asked about. */
  selections: CodeSelection[];
}

/** Mirrors explain::atlas::AtlasFile */
export interface AtlasFile {
  /** Relative to the project, with `/` separators. */
  path: string;
  bytes: number;
}

/** Mirrors explain::atlas::AtlasCollapsed: a directory too deep to list file by file. */
export interface AtlasCollapsed {
  dir: string;
  files: number;
  bytes: number;
}

/** Mirrors explain::atlas::Atlas */
export interface Atlas {
  files: AtlasFile[];
  collapsed: AtlasCollapsed[];
}

/** Mirrors explain::source::SourceFile */
export interface SourceFile {
  /** Relative to the project, with `/` separators. */
  path: string;
  text: string;
}
