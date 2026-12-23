import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useLayoutState } from "~/lib/layout-state";

/** Children as article content */
export function ContentSlide({
  children,
  ref,
}: {
  children: ReactNode;
  ref: RefObject<HTMLDivElement | null>;
}) {
  const state = useLayoutState();
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const children = [...(body.current?.children ?? [])] as HTMLElement[];

    // a custom post can lose paragraphs after the start has moved past them
    const shift = Math.min(state.paragraphShift, children.length);

    for (let i = 0; i < shift; i++) {
      children[i].style.display = "none";
    }
    for (let i = shift; i < children.length; i++) {
      children[i].style.display = "block";
    }
  }, [state.paragraphShift]);

  return (
    <div
      className="relative box-content flex w-96 flex-col overflow-hidden font-serif"
      style={{
        backgroundColor: state.bgColor,
        aspectRatio: state.ratio,
      }}
      ref={ref}
    >
      <div
        ref={body}
        className="[&_h2]:font-display absolute top-0 flex max-w-full flex-col gap-2 p-6 break-words [&_*]:my-[0.00001px]! [&_h2]:pt-1 [&_h2]:text-xl [&_h2]:font-semibold [&_li_:is(ol,ul)]:pl-5 [&_ol]:list-inside [&_ol]:list-decimal [&_pre]:font-serif [&_pre]:whitespace-pre-wrap [&_td]:pr-3 [&_th]:pr-3 [&_ul]:list-inside [&_ul]:list-disc"
        // must keep my-[0.00001px] for bug with modern-screenshot and firefox
        style={{ color: state.textColor }}
      >
        {children}
      </div>

      <div
        className="pointer-events-none absolute top-0 w-96 bg-linear-to-b"
        style={{
          backgroundImage: `linear-gradient(rgba(0,0,0,0) 50%, ${state.bgColor} 90%)`,
          aspectRatio: state.ratio,
        }}
      ></div>

      <span
        className="absolute bottom-4 w-full text-center leading-none font-semibold"
        style={{ color: state.textColor }}
      >
        Full Article in Bio
      </span>
    </div>
  );
}
