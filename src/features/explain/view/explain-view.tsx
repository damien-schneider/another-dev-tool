import {
  ChatLayout,
  ChatLayoutActions,
  ChatLayoutHeader,
  ChatLayoutTitle,
} from "@ctrl-ui/react/chat-layout";
import { useState } from "react";
import {
  type SettingsScope,
  useAgentSettings,
} from "@/features/agent/agent-settings";
import { ConversationHistory } from "@/features/agent/conversation-history";
import type { LibraryScope } from "@/features/library/library-model";
import type { ExplainLevel } from "@/lib/explain-ipc-types";
import type { CodeSelection } from "@/lib/review-ipc-types";
import { ClaudeCodeMissing } from "@/shared/components/claude-code-missing";
import { WalkthroughPane } from "../canvas/walkthrough-pane";
import { type ExplainSurface, ExplainSurfaceContext } from "../explain-surface";
import { prLabel } from "../review/pr-link";
import { useReview } from "../review/use-review";
import { ReviewView } from "../review/view/review-view";
import type { CodeRef } from "../source/code-ref";
import { SourcePane } from "../source/source-pane";
import { useExplainSession } from "../use-explain-session";
import { useDetailLevel } from "./detail-level";
import { ExplainIntro, NoProject } from "./explain-intro";
import { chooseFolder, ExplainProjectPicker } from "./explain-project-picker";
import { useExplainSubject } from "./explain-subject";
import { ExplainThread, type ThreadExtras } from "./explain-thread";

const EXPLAIN_SETTINGS_SCOPE: SettingsScope = {
  storagePrefix: "another-dev-tool.explain",
  defaults: { model: "opus", effort: "medium" },
};
const THREAD_STYLE = { "--cui-chat-layout-column-max-inline-size": "46rem" };

/** What sits beside the conversation: the last thing the reader opened from an answer. */
type Side =
  | { kind: "source"; project: string; codeRef: CodeRef }
  | { kind: "walkthrough"; project: string; source: string };

export interface ExplainViewProps {
  projects: readonly LibraryScope[];
  favoritePaths: ReadonlySet<string>;
  onToggleFavorite: (path: string) => Promise<void>;
}

export function ExplainView({
  projects,
  favoritePaths,
  onToggleFavorite,
}: ExplainViewProps) {
  const subject = useExplainSubject();
  const review = useReview(subject.review);
  const project = subject.review
    ? (review.snapshot?.checkoutDir ?? null)
    : subject.project;
  const session = useExplainSession(project);
  const [level, setLevel] = useDetailLevel();
  const [settings, setSettings] = useAgentSettings(EXPLAIN_SETTINGS_SCOPE);
  const [draft, setDraft] = useState("");
  const [side, setSide] = useState<Side | null>(null);

  const openSource = (codeRef: CodeRef) => {
    if (project !== null) {
      setSide({ kind: "source", project, codeRef });
    }
  };

  const browse = async () => {
    const picked = await chooseFolder();
    if (picked) {
      subject.openProject(picked);
    }
  };

  const ask = (
    text: string,
    at: ExplainLevel = level,
    selections: CodeSelection[] = []
  ) => session.ask({ text, level: at, settings, selections });
  const surface: ExplainSurface | null =
    project === null
      ? null
      : {
          project,
          openRef: openSource,
          ask: session.running ? null : (text) => ask(text),
          openWalkthrough: (source) =>
            setSide({ kind: "walkthrough", project, source }),
        };

  const thread = (extras: ThreadExtras) => (
    <ExplainThread
      ask={ask}
      draft={draft}
      level={level}
      onDraftChange={setDraft}
      onLevelChange={setLevel}
      onOpenReview={subject.openReview}
      onSettingsChange={setSettings}
      session={session}
      settings={settings}
      {...extras}
    />
  );

  const subjectBody = () => {
    if (subject.review) {
      return (
        <ReviewView
          ask={(text, selections) => ask(text, level, selections)}
          key={prLabel(subject.review)}
          onOpenSource={openSource}
          renderThread={thread}
          review={review}
          session={session}
        />
      );
    }
    if (project === null) {
      return <NoProject onChoose={browse} />;
    }
    return thread({
      intro: (
        <ExplainIntro onPick={(prompt) => ask(prompt)} project={project} />
      ),
      onSend: (text) => ask(text),
    });
  };

  const shownSide = side !== null && side.project === project ? side : null;

  return (
    <ExplainSurfaceContext value={surface}>
      <div className="flex h-full min-h-0">
        <ChatLayout
          chrome="embedded"
          className="min-w-0 flex-1"
          style={THREAD_STYLE}
        >
          <ChatLayoutHeader
            className="h-(--titlebar-height) shrink-0"
            data-tauri-drag-region="deep"
          >
            {/* biome-ignore lint/a11y/useHeadingContent: the title's children become the heading's content */}
            <ChatLayoutTitle render={<h1 />}>Explain</ChatLayoutTitle>
            <ExplainProjectPicker
              favoritePaths={favoritePaths}
              onChange={subject.openProject}
              onOpenReview={subject.openReview}
              onToggleFavorite={onToggleFavorite}
              project={subject.project}
              projects={projects}
              review={subject.review}
            />
            <ChatLayoutActions>
              {project !== null && session.available ? (
                <ConversationHistory
                  heading={
                    subject.review
                      ? "About this pull request"
                      : "About this project"
                  }
                  session={session}
                />
              ) : null}
            </ChatLayoutActions>
          </ChatLayoutHeader>
          {session.available ? (
            subjectBody()
          ) : (
            <ClaudeCodeMissing madeBy="Explanations are written" />
          )}
        </ChatLayout>
        {shownSide?.kind === "source" ? (
          <SourcePane
            codeRef={shownSide.codeRef}
            onClose={() => setSide(null)}
            project={shownSide.project}
          />
        ) : null}
        {shownSide?.kind === "walkthrough" ? (
          <WalkthroughPane
            onClose={() => setSide(null)}
            project={shownSide.project}
            source={shownSide.source}
          />
        ) : null}
      </div>
    </ExplainSurfaceContext>
  );
}
