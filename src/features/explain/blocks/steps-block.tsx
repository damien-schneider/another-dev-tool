import {
  Timeline,
  TimelineContent,
  TimelineDescription,
  TimelineIndicator,
  TimelineItem,
  TimelineMeta,
  TimelineSeparator,
  TimelineTitle,
} from "@ctrl-ui/react/ui/timeline";
import { Text } from "@ctrl-ui/react/ui/typography";

import { CodeRefLink } from "../source/code-ref-link";
import { keyedByContent, type StepsSpec } from "./block-specs";

export function StepsBlock({ spec }: { spec: StepsSpec }) {
  return (
    <Timeline>
      {keyedByContent(spec.steps, (step) => step.title).map(
        ({ key, item: step }, index) => (
          <TimelineItem key={key} state="neutral">
            <TimelineIndicator aria-hidden="true">
              <span className="text-micro font-medium tabular-nums">
                {index + 1}
              </span>
            </TimelineIndicator>
            <TimelineSeparator />
            <TimelineContent>
              <TimelineTitle>{step.title}</TimelineTitle>
              {step.detail ? (
                <TimelineDescription>{step.detail}</TimelineDescription>
              ) : null}
              {step.value ? (
                <div className="w-fit max-w-full overflow-x-auto rounded-sm bg-[oklch(from_var(--foreground)_l_c_h/0.06)] px-1.5 py-0.5">
                  <Text mono size="caption">
                    {step.value}
                  </Text>
                </div>
              ) : null}
              {step.ref ? (
                <TimelineMeta>
                  <CodeRefLink codeRef={step.ref} />
                </TimelineMeta>
              ) : null}
            </TimelineContent>
          </TimelineItem>
        )
      )}
    </Timeline>
  );
}
