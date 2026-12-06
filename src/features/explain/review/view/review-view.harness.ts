import { vi } from "vitest";

import type {
  ChangedFile,
  FileTexts,
  PrKey,
  ReviewProgress,
  ReviewSnapshot,
  ReviewStage,
} from "@/lib/review-ipc-types";

import { eventsModule, ipcModule } from "../../use-explain-session.harness";

export const KEY: PrKey = {
  host: "github.com",
  owner: "acme",
  repo: "shop",
  number: 42,
};
export const LINK = "https://github.com/acme/shop/pull/42";
export const HEAD = "a".repeat(40);
export const CHECKOUT = "/data/reviews/acme-shop-42";

export const CART: ChangedFile = {
  path: "src/cart.ts",
  oldPath: null,
  status: "modified",
  additions: 2,
  deletions: 1,
  binary: false,
  generated: false,
  submodule: false,
  oldMode: "100644",
  newMode: "100644",
  headBlob: "b".repeat(40),
  viewed: false,
};

const CART_TEXTS: FileTexts = {
  path: "src/cart.ts",
  old: { kind: "text", text: "const total = 1;\nexport { total };\n" },
  new: {
    kind: "text",
    text: "const total = 2;\nconst tax = 0.2;\nexport { total };\n",
  },
};

export function snapshotAt(stage: ReviewStage): ReviewSnapshot {
  return {
    id: 5,
    key: KEY,
    checkoutDir: CHECKOUT,
    sourceDir: "/work/shop",
    headOid: HEAD,
    baseOid: "c".repeat(40),
    baseRef: "main",
    mergeBase: "d".repeat(40),
    seenHeadOid: null,
    pull: {
      number: 42,
      title: "Charge tax at checkout",
      body: "",
      author: { login: "ana" },
      state: "OPEN",
      isDraft: false,
      baseRefName: "main",
      baseRefOid: "c".repeat(40),
      headRefName: "tax",
      headRefOid: HEAD,
      url: LINK,
      updatedAt: "2025-01-01T00:00:00Z",
    },
    checkedAt: null,
    held: false,
    openedAt: 0,
    progress: { reviewId: 5, stage },
    offline: false,
  };
}

const progressHandlers: ((event: ReviewProgress) => void)[] = [];

export const reviewMocks = {
  reviewOpen: vi.fn(),
  reviewGet: vi.fn(),
  reviewCheck: vi.fn(),
  reviewTouch: vi.fn(),
  reviewChanges: vi.fn(),
  reviewFiles: vi.fn(),
  reviewThreads: vi.fn(),
  reviewCommits: vi.fn(),
  reviewUpdate: vi.fn(),
  reviewCancel: vi.fn(),
  reviewSetViewed: vi.fn(),
  reviewInbox: vi.fn(),
};

export const reviewIpcModule = { ...ipcModule, ...reviewMocks };

export const reviewEventsModule = {
  ...eventsModule,
  onReviewProgress: (handler: (event: ReviewProgress) => void) => {
    progressHandlers.push(handler);
    return Promise.resolve(() => undefined);
  },
};

export const emitProgress = (stage: ReviewStage) => {
  for (const handler of progressHandlers) {
    handler({ reviewId: 5, stage });
  }
};

export function resetReviewMocks(stage: ReviewStage = "ready") {
  progressHandlers.length = 0;
  for (const mock of Object.values(reviewMocks)) {
    mock.mockReset().mockResolvedValue(null);
  }
  reviewMocks.reviewOpen.mockResolvedValue(snapshotAt(stage));
  reviewMocks.reviewGet.mockResolvedValue(snapshotAt(stage));
  reviewMocks.reviewUpdate.mockResolvedValue(snapshotAt("ready"));
  reviewMocks.reviewCheck.mockResolvedValue({
    pull: snapshotAt(stage).pull,
    headChanged: false,
    newCommits: null,
    baseChanged: false,
    offline: false,
  });
  reviewMocks.reviewChanges.mockResolvedValue([CART]);
  reviewMocks.reviewFiles.mockResolvedValue([CART_TEXTS]);
  reviewMocks.reviewThreads.mockResolvedValue([]);
  reviewMocks.reviewCommits.mockResolvedValue([]);
  reviewMocks.reviewInbox.mockResolvedValue({
    waiting: [],
    mine: [],
    recent: [],
    github: "ok",
  });
}
