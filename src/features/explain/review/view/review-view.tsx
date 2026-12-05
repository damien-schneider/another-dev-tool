import { ActionBarItem } from "@ctrl-ui/react/action-bar";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@ctrl-ui/react/ui/resizable";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ClipboardCopy, SquareDashedText } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { answerText } from "@/features/agent/agent-steps";
import { ReferenceChip } from "@/features/agent/composer-references";
import { reviewThreads } from "@/lib/ipc";
import type {
  CodeSelection,
  ReviewRange,
  ReviewSnapshot,
  ReviewThread,
} from "@/lib/review-ipc-types";
import { useStoredFlag } from "@/lib/stored-flag";

import {
  type ExplainSurface,
  ExplainSurfaceContext,
} from "../../explain-surface";
import type { CodeRef } from "../../source/code-ref";
import type { UseExplainSession } from "../../use-explain-session";
import { ReviewIntro } from "../../view/explain-intro";
import type { ThreadExtras } from "../../view/explain-thread";
import { selectionLabel, toCodeSelections } from "../code-selection";
import { DiffPage, type Picked } from "../diff/diff-page";
import { DiffToolbar } from "../diff/diff-toolbar";
import type { DiffOptions } from "../diff/file-section";
import { FileTree } from "../diff/file-tree";
import { forGithub } from "../github-link";
import { type LineSelection, useLineSelection } from "../use-line-selection";
import type { UseReview } from "../use-review";
import { type ReviewFiles, useReviewFiles } from "../use-review-files";
import { PrepareState } from "./prepare-state";
import { ReviewCanvasPanel } from "./review-canvas";
import { ReviewHeader } from "./review-header";
import { UpdateBanner } from "./update-banner";
import { useReviewCanvas } from "./use-review-canvas";

const WIDE = "(min-width: 1100px)";

function useWide() {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(WIDE).matches
  );
}

function lastAnswer(session: UseExplainSession) {
  const start = session.messages.findLastIndex(
    (message) => message.role === "you"
  );
  return answerText(
    session.messages
      .slice(start + 1)
      .flatMap((message) => (message.role === "agent" ? message.parts : []))
  );
}

function useThreads(reviewId: number | null, session: UseExplainSession) {
  const [threads, setThreads] = useState<ReviewThread[]>([]);
  useEffect(() => {
    if (reviewId === null || session.running) {
      return;
    }
    let live = true;
    reviewThreads(reviewId)
      .then((found) => {
        if (live) {
          setThreads(found);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [reviewId, session.running]);
  return threads;
}

function useDiffOptions(): [
  DiffOptions,
  (change: Partial<DiffOptions>) => void,
] {
  const [split, setSplit] = useStoredFlag(
    "another-dev-tool.review-split",
    false
  );
  const [wrap, setWrap] = useStoredFlag("another-dev-tool.review-wrap", false);
  const [ignoreWhitespace, setIgnoreWhitespace] = useStoredFlag(
    "another-dev-tool.review-hide-whitespace",
    false
  );
  const options = { split, wrap, ignoreWhitespace };
  const change = (next: Partial<DiffOptions>) => {
    const merged = { ...options, ...next };
    setSplit(merged.split);
    setWrap(merged.wrap);
    setIgnoreWhitespace(merged.ignoreWhitespace);
  };
  return [options, change];
}

function usePicked(
  files: ReviewFiles,
  ranges: LineSelection["ranges"],
  head: string | null,
  ignoreWhitespace: boolean
) {
  return useMemo<Picked[]>(() => {
    if (head === null) {
      return [];
    }
    return Object.entries(ranges).flatMap(([path, covered]) => {
      const file = files.files?.find((each) => each.path === path);
      const texts = files.texts[path];
      if (!(file && texts)) {
        return [];
      }
      return covered.flatMap((range, index) =>
        toCodeSelections(file, texts, [range], head, ignoreWhitespace).map(
          (found) => ({ path, index, selection: found })
        )
      );
    });
  }, [files.files, files.texts, head, ignoreWhitespace, ranges]);
}

function SelectionChips({
  picked,
  onRemove,
}: {
  picked: readonly Picked[];
  onRemove: (path: string, index: number) => void;
}) {
  return picked.map((each) => (
    <ReferenceChip
      icon={<SquareDashedText aria-hidden="true" />}
      included
      key={`${each.path}-${each.index}`}
      label={selectionLabel(each.selection)}
      onToggle={() => onRemove(each.path, each.index)}
      title={each.path}
    />
  ));
}

function CopyForGithub({
  snapshot,
  session,
}: {
  snapshot: ReviewSnapshot;
  session: UseExplainSession;
}) {
  const head = snapshot.headOid;
  if (head === null) {
    return null;
  }
  return (
    <ActionBarItem
      icon={<ClipboardCopy />}
      onClick={() => {
        writeText(forGithub(lastAnswer(session), snapshot.key, head)).catch(
          () => undefined
        );
      }}
    >
      Copy for GitHub
    </ActionBarItem>
  );
}

/** The follow-up an answer's blocks may send: only once the code is ready and no answer is running. */
const followUp = (
  stage: string | undefined,
  running: boolean,
  ask: (text: string, selections: CodeSelection[]) => Promise<void>
): ExplainSurface["ask"] =>
  stage === "ready" && !running ? (text) => ask(text, []) : null;

/** A pull request under review: its diff to select lines in, beside the conversation about it. */
export function ReviewView({
  review,
  session,
  ask,
  renderThread,
  onOpenSource,
}: {
  review: UseReview;
  session: UseExplainSession;
  ask: (text: string, selections: CodeSelection[]) => Promise<void>;
  renderThread: (extras: ThreadExtras) => ReactNode;
  onOpenSource: (codeRef: CodeRef) => void;
}) {
  const { snapshot } = review;
  const [range, setRange] = useState<ReviewRange>({ kind: "all" });
  const [options, changeOptions] = useDiffOptions();
  const [treeStored, setTreeStored] = useStoredFlag(
    "another-dev-tool.review-files",
    true
  );
  const [narrowTree, setNarrowTree] = useState(false);
  const wide = useWide();
  const [current, setCurrent] = useState<string | null>(null);
  const files = useReviewFiles(snapshot, range);
  const canvas = useReviewCanvas(snapshot, files.files);
  const head = snapshot?.headOid ?? null;
  const selection = useLineSelection(head);
  const threads = useThreads(snapshot?.id ?? null, session);
  const scrollRef = useRef<HTMLElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stage = review.progress?.stage;

  const picked = usePicked(
    files,
    selection.ranges,
    head,
    options.ignoreWhitespace
  );

  const navigate = (path: string) => {
    setCurrent(path);
    const file = files.files?.find((each) => each.path === path);
    if (file && !files.isOpen(file)) {
      files.setOpen(file, true);
    }
    scrollRef.current
      ?.querySelector(`section[data-path="${CSS.escape(path)}"]`)
      ?.scrollIntoView({ block: "start" });
  };

  const surface: ExplainSurface | null = snapshot && {
    project: snapshot.checkoutDir,
    ask: followUp(stage, session.running, ask),
    openWalkthrough: canvas.open,
    openRef: (codeRef) => {
      canvas.close();
      if (files.files?.some((file) => file.path === codeRef.path)) {
        navigate(codeRef.path);
      } else {
        onOpenSource(codeRef);
      }
    },
  };

  const send = async (text: string) => {
    await ask(
      text,
      picked.map((each) => each.selection)
    );
    selection.clear();
  };

  const locked =
    stage === "ready" ? null : "You can ask once the code is ready…";
  const readable = Boolean(
    snapshot?.sourceDir && snapshot.headOid && snapshot.mergeBase
  );
  const showDiff =
    readable && stage !== "failed" && stage !== "needsSource" && head !== null;
  const treeShown = (wide ? treeStored : narrowTree) && showDiff;

  const thread = renderThread({
    intro: snapshot ? (
      <ReviewIntro
        onPick={(prompt) => ask(prompt, [])}
        title={snapshot.pull.title}
      />
    ) : null,
    onSend: send,
    attached: picked.length ? (
      <SelectionChips onRemove={selection.remove} picked={picked} />
    ) : undefined,
    locked,
    label: "Ask about this pull request",
    textareaRef: composerRef,
    answerActions: snapshot ? (
      <CopyForGithub session={session} snapshot={snapshot} />
    ) : null,
  });

  return (
    <ExplainSurfaceContext value={surface}>
      <div className="flex min-h-0 flex-1 flex-col">
        {snapshot ? <ReviewHeader snapshot={snapshot} /> : null}
        <UpdateBanner
          answering={session.running}
          onUpdated={() => setRange({ kind: "sinceSeen" })}
          review={review}
        />
        <ResizablePanelGroup className="min-h-0 flex-1" variant="nested">
          {treeShown && files.files ? (
            <>
              <ResizablePanel
                className="flex"
                defaultSize="16rem"
                groupResizeBehavior="preserve-pixel-size"
                id="files"
                maxSize="28rem"
                minSize="12rem"
              >
                <FileTree
                  current={current}
                  files={files.files}
                  onChoose={navigate}
                />
              </ResizablePanel>
              <ResizableHandle
                aria-label="Resize Files panel"
                variant="hover"
              />
            </>
          ) : null}
          <ResizablePanel className="flex flex-col" id="diff" minSize="24rem">
            <ReviewCanvasPanel canvas={canvas}>
              {showDiff && snapshot && head ? (
                <>
                  <DiffToolbar
                    files={files.files}
                    offerSinceSeen={
                      snapshot.seenHeadOid !== null &&
                      snapshot.seenHeadOid !== head
                    }
                    onOptionsChange={changeOptions}
                    onRangeChange={setRange}
                    onTreeShownChange={wide ? setTreeStored : setNarrowTree}
                    options={options}
                    range={range}
                    reviewId={snapshot.id}
                    treeShown={treeShown}
                  />
                  <DiffPage
                    current={current}
                    files={files}
                    head={head}
                    locked={locked !== null || session.running}
                    onAsk={send}
                    onCompose={() => composerRef.current?.focus()}
                    onCurrentChange={setCurrent}
                    onNavigate={navigate}
                    onOpenConversation={session.openConversation}
                    options={options}
                    picked={picked}
                    scrollRef={scrollRef}
                    selection={selection}
                    snapshot={snapshot}
                    threads={threads}
                  />
                </>
              ) : (
                <PrepareState review={review} />
              )}
            </ReviewCanvasPanel>
          </ResizablePanel>
          <ResizableHandle aria-label="Resize conversation" variant="hover" />
          <ResizablePanel
            className="flex flex-col"
            defaultSize="26rem"
            groupResizeBehavior="preserve-pixel-size"
            id="chat"
            maxSize="44rem"
            minSize="20rem"
          >
            {thread}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </ExplainSurfaceContext>
  );
}
