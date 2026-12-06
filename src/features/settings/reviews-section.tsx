import { Alert, AlertDescription, AlertTitle } from "@ctrl-ui/react/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@ctrl-ui/react/ui/alert-dialog";
import { Button } from "@ctrl-ui/react/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@ctrl-ui/react/ui/item";
import { Spinner } from "@ctrl-ui/react/ui/spinner";
import { Heading, Text } from "@ctrl-ui/react/ui/typography";
import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { displayPath } from "@/features/destinations/destination-path";
import { formatSize } from "@/lib/format-size";
import { useHomeDirectory } from "@/lib/home-dir";
import {
  reviewDeleteAll,
  reviewDiscard,
  reviewForgetSource,
  reviewStorage,
  toIpcError,
} from "@/lib/ipc";
import type { ReviewStorage } from "@/lib/review-ipc-types";

import { SettingsSection } from "./settings-section";

const ROW_STYLE = {
  "--cui-item-padding-inline": "0px",
  "--cui-item-padding-block": "calc(var(--spacing) * 2.5)",
} as const;

function errorMessage(cause: unknown): string {
  const error = toIpcError(cause);
  return error.code === "agent_busy"
    ? "Wait for the current answer to finish, then try again."
    : error.message;
}

function DeleteAllDialog({
  open,
  deleting,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  deleting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!deleting) {
          onOpenChange(next);
        }
      }}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete all reviews?</AlertDialogTitle>
          <AlertDialogDescription>
            Every review's code, the light copies and their Explain
            conversations are removed. Your own clones are left alone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose disabled={deleting}>Cancel</AlertDialogClose>
          <Button
            disabled={deleting}
            onClick={onConfirm}
            tone="danger"
            variant="solid"
          >
            {deleting ? <Spinner aria-hidden="true" /> : null}
            Delete all
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ReviewsSection() {
  const home = useHomeDirectory();
  const [storage, setStorage] = useState<ReviewStorage | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = async () => {
    try {
      setStorage(await reviewStorage());
    } catch (cause) {
      setFailure(errorMessage(cause));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      setConfirming(false);
    } catch (cause) {
      setFailure(errorMessage(cause));
      setConfirming(false);
    } finally {
      setBusy(false);
      await load();
    }
  };

  const reviews = storage?.reviews ?? [];
  const held = reviews.filter((review) => review.held);
  const sources = storage?.sources ?? [];
  const count = reviews.length;

  return (
    <SettingsSection
      action={
        <Button
          disabled={
            busy || storage === null || (count === 0 && sources.length === 0)
          }
          onClick={() => setConfirming(true)}
          tone="danger"
        >
          Delete all reviews
        </Button>
      }
      description="A review is deleted a day after you last opened it."
      title="Reviews"
    >
      {storage ? (
        <Text as="p">
          {formatSize(storage.bytes)} used by {count}{" "}
          {count === 1 ? "review" : "reviews"}.
        </Text>
      ) : null}
      {failure ? (
        <Alert tone="danger">
          <CircleAlert />
          <AlertTitle>The reviews could not be updated</AlertTitle>
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      ) : null}
      {held.length > 0 ? (
        <div className="flex flex-col gap-1">
          <Heading level={3} size="label">
            Kept because of edits
          </Heading>
          <Text as="p" tone="muted">
            These reviews' code was edited, so they aren't deleted until the
            edits are discarded.
          </Text>
          <ul className="divide-border divide-y">
            {held.map((review) => (
              <li key={review.id}>
                <Item style={ROW_STYLE}>
                  <ItemContent>
                    <ItemTitle>
                      {review.key.owner}/{review.key.repo} #{review.key.number}
                    </ItemTitle>
                    <ItemDescription>{review.pull.title}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      disabled={busy}
                      onClick={() => run(() => reviewDiscard(review.id))}
                    >
                      Discard edits
                    </Button>
                  </ItemActions>
                </Item>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {sources.length > 0 ? (
        <div className="flex flex-col gap-1">
          <Heading level={3} size="label">
            Remembered repositories
          </Heading>
          <ul className="divide-border divide-y">
            {sources.map((source) => {
              const name = `${source.owner}/${source.repo}`;
              return (
                <li key={`${source.host}/${name}`}>
                  <Item style={ROW_STYLE}>
                    <ItemContent>
                      <ItemTitle>{name}</ItemTitle>
                      <ItemDescription>
                        {source.kind === "folder" ? "Your clone" : "Light copy"}{" "}
                        ·{" "}
                        <Text className="truncate" mono title={source.dir}>
                          {displayPath(source.dir, home)}
                        </Text>
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            reviewForgetSource({
                              host: source.host,
                              owner: source.owner,
                              repo: source.repo,
                            })
                          )
                        }
                      >
                        Forget
                      </Button>
                    </ItemActions>
                  </Item>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <DeleteAllDialog
        deleting={busy}
        onConfirm={() => run(reviewDeleteAll)}
        onOpenChange={setConfirming}
        open={confirming}
      />
    </SettingsSection>
  );
}
