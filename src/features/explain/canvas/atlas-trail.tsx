import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@ctrl-ui/react/ui/breadcrumb";
import { Fragment, type Ref } from "react";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Where the current stop looks, from the repository root down: the "you are here" marker. */
export function AtlasTrail({
  trail,
  ref,
}: {
  trail: readonly string[];
  ref?: Ref<HTMLDivElement>;
}) {
  const last = trail.at(-1);
  return (
    <div
      className="bg-card/90 border-border rounded-md border px-2.5 py-1 shadow-sm @max-[900px]:max-w-[calc(100cqw-14rem)]"
      ref={ref}
    >
      <Breadcrumb aria-label="You are here">
        <BreadcrumbList>
          <BreadcrumbItem>
            {last === undefined ? (
              <BreadcrumbPage>Repository</BreadcrumbPage>
            ) : (
              "Repository"
            )}
          </BreadcrumbItem>
          {trail.map((path) => (
            <Fragment key={path}>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                {path === last ? (
                  <BreadcrumbPage>{nameOf(path)}</BreadcrumbPage>
                ) : (
                  nameOf(path)
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}
