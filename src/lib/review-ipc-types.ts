/** Mirrors review::key::PrKey */
export interface PrKey {
  host: string;
  owner: string;
  repo: string;
  number: number;
}

/** Mirrors review::github::Pull */
export interface Pull {
  number: number;
  title: string;
  body: string;
  author: { login: string };
  /** `OPEN`, `CLOSED` or `MERGED`, as GitHub reports it. */
  state: string;
  isDraft: boolean;
  baseRefName: string;
  baseRefOid: string;
  headRefName: string;
  headRefOid: string;
  url: string;
  updatedAt: string;
}

/** Mirrors db::reviews_repo::Review */
export interface Review {
  id: number;
  key: PrKey;
  checkoutDir: string;
  sourceDir: string | null;
  headOid: string | null;
  baseOid: string | null;
  baseRef: string | null;
  mergeBase: string | null;
  seenHeadOid: string | null;
  pull: Pull;
  checkedAt: number | null;
  /** The checkout has edits, so cleanup keeps it until the user discards them. */
  held: boolean;
  openedAt: number;
}

/** Mirrors review::Stage */
export type ReviewStage =
  | "idle"
  | "locating"
  | "downloading"
  | "fetching"
  | "reading"
  | "checkingOut"
  | "ready"
  | "needsSource"
  | "failed";

/** Mirrors review::Progress; `code` is an AppErrorCode or `cancelled`. */
export interface ReviewProgress {
  reviewId: number;
  stage: ReviewStage;
  message?: string;
  code?: string;
  /** Bytes GitHub reports for the repository, offered with the light-copy choice. */
  size?: number;
}

/** Mirrors review::Snapshot */
export interface ReviewSnapshot extends Review {
  progress: ReviewProgress;
  /** GitHub couldn't be reached, so the pull request is as of `checkedAt`. */
  offline: boolean;
}

/** Mirrors review::prepare::Choice */
export type SourceChoice = { kind: "folder"; path: string } | { kind: "light" };

/** Mirrors review::github::InboxPull */
export interface InboxPull {
  key: PrKey;
  title: string;
  author: string;
  updatedAt: string;
  isDraft: boolean;
}

/** Mirrors commands::review::GithubStatus */
export type GithubStatus =
  | "ok"
  | "missing"
  | "signedOut"
  | "offline"
  | "failed";

/** Mirrors commands::review::Inbox */
export interface ReviewInbox {
  waiting: InboxPull[];
  mine: InboxPull[];
  recent: Review[];
  github: GithubStatus;
}

/** Mirrors commands::review::Range */
export type ReviewRange =
  | { kind: "all" }
  | { kind: "sinceSeen" }
  | { kind: "commit"; sha: string };

/** Mirrors git::changes::FileStatus */
export type FileStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "typeChanged";

/** Mirrors git::changes::ChangedFile */
export interface ChangedFile {
  path: string;
  oldPath: string | null;
  status: FileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  generated: boolean;
  submodule: boolean;
  oldMode: string;
  newMode: string;
  /** The file's blob at the review's head; a new blob means its content changed. */
  headBlob: string | null;
  viewed: boolean;
}

/** Mirrors git::changes::FileSide */
export type FileSide =
  | { kind: "text"; text: string }
  | { kind: "image"; mediaType: string; base64: string }
  | { kind: "binary"; size: number }
  | { kind: "tooLarge"; size: number }
  | { kind: "absent" }
  | { kind: "submodule"; oid: string };

/** Mirrors commands::review::FileTexts */
export interface FileTexts {
  path: string;
  old: FileSide;
  new: FileSide;
}

/** Mirrors git::changes::Commit */
export interface ReviewCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

/** Mirrors explain::selection::SelectedLine */
export interface SelectedLine {
  kind: "add" | "del" | "context";
  old?: number;
  new?: number;
  text: string;
}

/** Mirrors explain::selection::CodeSelection */
export interface CodeSelection {
  path: string;
  oldPath?: string;
  /** The head commit the lines were read at. */
  head: string;
  lines: SelectedLine[];
}

/** Mirrors db::reviews_repo::Thread */
export interface ReviewThread {
  conversationId: string;
  messageId: number;
  question: string;
  selections: CodeSelection[];
}

/** Mirrors commands::review::Check */
export interface ReviewCheck {
  pull: Pull;
  headChanged: boolean;
  /** Absent when the old head is no longer in the pull request: it was force-pushed. */
  newCommits: number | null;
  baseChanged: boolean;
  offline: boolean;
}

/** Mirrors db::reviews_repo::Source */
export interface ReviewSource {
  host: string;
  owner: string;
  repo: string;
  dir: string;
  kind: "folder" | "light";
}

/** Mirrors commands::review::Storage */
export interface ReviewStorage {
  bytes: number;
  reviews: Review[];
  sources: ReviewSource[];
}
