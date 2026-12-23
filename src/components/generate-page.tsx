import {
  Children,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { LoaderCircleIcon } from "lucide-react";
import { useLayoutState, type LayoutState } from "~/lib/layout-state";
import { ContentSlide } from "./content-slide";
import { FitWidth } from "./fit-width";
import { OptionsForm } from "./options-form";
import { TitleSlide } from "./title-slide";

/** one clear pixel */
const BLANK =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/*
  The form beside the slides it shapes. A phone (or any narrow column) puts the
  slides first, as a row to swipe, since they are what the form is for; a wide
  one keeps the form at the left and the slides in view beside it.
*/
export function GeneratePage({
  defaultTitle,
  defaultArticleByline,
  defaultImageByline,
  imageURI,
  linkBar,
  children,
}: {
  defaultTitle: string;
  defaultArticleByline: string;
  defaultImageByline: string;
  imageURI?: string;
  /** the article's link and the button to read another, above the form */
  linkBar?: ReactNode;
  children: ReactNode;
}) {
  const state = useLayoutState();
  const [isOverflowing, setIsOverflowing] = useState(false);
  const titleSlideRef = useRef<HTMLDivElement>(null);
  const contentSlideRef = useRef<HTMLDivElement>(null);
  const titleSlideImgRef = useRef<HTMLImageElement>(null);
  const contentSlideImgRef = useRef<HTMLImageElement>(null);

  /* an edit to one slide leaves the other's image alone: these are the
     options each does not show, so one added later redraws both */
  const titleImage = useSlideImage(
    titleSlideRef,
    titleSlideImgRef,
    without(state, ["paragraphShift"]),
    imageURI,
  );
  const contentImage = useSlideImage(
    contentSlideRef,
    contentSlideImgRef,
    without(state, [
      "title",
      "titleSize",
      "articleByline",
      "imageByline",
      "bylineSize",
    ]),
    children,
  );

  // set the title and bylines on mount and clear them on unmount: the store
  // outlives this island across client-side navigation
  useEffect(() => {
    state.setTitle(defaultTitle);
    state.setArticleByline(defaultArticleByline);
    state.setImageByline(defaultImageByline);

    return () => useLayoutState.getState().clearArticle();
    /* mount only: after that the store holds the member's edits */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // on layout change, check if title slide is overflowing
  useEffect(() => {
    const slide = titleSlideRef.current!;
    setIsOverflowing(slide.scrollHeight > slide.clientHeight);
  }, [state]);

  return (
    <div className="@container">
      <div className="grid grid-cols-1 items-start gap-6 @4xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] @4xl:grid-rows-[auto_1fr] @4xl:gap-x-10">
        {linkBar}

        <section
          aria-label="Slides"
          className="space-y-2 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1"
        >
          <div className="flex gap-4 @max-md:-mx-4 @max-md:snap-x @max-md:snap-mandatory @max-md:scroll-px-4 @max-md:overflow-x-auto @max-md:px-4">
            <Slide
              label="Title slide"
              imgRef={titleSlideImgRef}
              rendering={state.renderImages}
              failed={titleImage.failed}
            >
              <TitleSlide imageURI={imageURI} ref={titleSlideRef} />
            </Slide>
            <Slide
              label="Content slide"
              imgRef={contentSlideImgRef}
              rendering={state.renderImages}
              failed={contentImage.failed}
            >
              <ContentSlide ref={contentSlideRef}>{children}</ContentSlide>
            </Slide>
          </div>

          {state.renderImages &&
            (titleImage.missing || contentImage.missing) && (
              <p role="alert" className="text-destructive text-sm">
                A picture didn't load, so it's missing from the slide. Reload
                the page to try again.
              </p>
            )}
          <p className="text-muted-foreground text-sm">
            {state.renderImages ? (
              <>
                <span className="pointer-coarse:hidden">
                  Right-click a slide to save it.
                </span>
                <span className="pointer-fine:hidden">
                  Press and hold a slide to save it.
                </span>
              </>
            ) : (
              "Take a screenshot of each slide to save it."
            )}
          </p>
        </section>

        <OptionsForm
          paragraphs={Children.count(children)}
          titleOverflow={isOverflowing}
        />
      </div>
    </div>
  );
}

/** the options, but for some, as text to compare */
const without = (state: LayoutState, some: (keyof LayoutState)[]) =>
  JSON.stringify({
    ...state,
    ...Object.fromEntries(some.map((option) => [option, undefined])),
  });

/** makes the image of one slide: cleared when the options or the article it
    shows change, and drawn again once the edits pause */
function useSlideImage(
  slideRef: RefObject<HTMLDivElement | null>,
  imgRef: RefObject<HTMLImageElement | null>,
  options: string,
  article: ReactNode,
) {
  const on = useLayoutState((state) => state.renderImages);
  /* a render that fails would otherwise leave "Rendering" up for good */
  const [failed, setFailed] = useState(false);
  /* the renderer leaves a picture it cannot fetch out, and says nothing */
  const [missing, setMissing] = useState(false);
  /* counts the fonts to land: one that lands late lays the slide out again,
     with nothing edited */
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    const landed = () => setFonts((times) => times + 1);
    document.fonts?.addEventListener("loadingdone", landed);
    return () => document.fonts?.removeEventListener("loadingdone", landed);
  }, []);

  useEffect(() => {
    if (!on) return;
    imgRef.current!.src = "";

    let cancelled = false;
    const timer = setTimeout(() => {
      setFailed(false);

      void (async () => {
        /* imported here so it does not delay hydration */
        const { domToPng } = await import("modern-screenshot");
        const node = slideRef.current;
        if (cancelled || !node) return; // unmounted while importing

        let left = false;
        const uri = await domToPng(node, {
          scale: 4,
          /* the slide's own size, not its size on screen: a phone shows it
             scaled down, and the saved image must not shrink with it */
          width: node.offsetWidth,
          height: node.offsetHeight,
          fetch: {
            placeholderImage: () => {
              left = true;
              return BLANK;
            },
          },
        });
        if (cancelled) return;
        setMissing(left);

        // unmounting mid-render nulls this without setting `cancelled`
        if (imgRef.current) imgRef.current.src = uri;
      })().catch((error: unknown) => {
        console.error("could not render the slide", error);
        if (!cancelled) setFailed(true);
      });
    }, 300);

    // a newer layout, or leaving the page, supersedes this run
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [slideRef, imgRef, on, options, article, fonts]);

  return { failed, missing };
}

/** one slide, shown to fit its column, with its saved image laid over it */
function Slide({
  label,
  imgRef,
  rendering,
  failed,
  children,
}: {
  label: string;
  imgRef: RefObject<HTMLImageElement | null>;
  rendering: boolean;
  failed: boolean;
  children: ReactNode;
}) {
  return (
    <figure
      aria-label={label}
      className="min-w-0 shrink-0 @max-md:w-[85%] @max-md:snap-start @md:max-w-96 @md:flex-1"
    >
      <FitWidth>
        <div className="relative">
          {children}
          {rendering && (
            <>
              <div className="absolute top-0 left-0 z-10 flex h-full w-full items-center justify-center gap-2 bg-black/50 text-white">
                {failed ? (
                  <span className="px-6 text-center text-sm">
                    Couldn't make the image. Turn off Slides as images and take
                    a screenshot instead.
                  </span>
                ) : (
                  <>
                    <LoaderCircleIcon className="animate-spin" />
                    Rendering
                  </>
                )}
              </div>
              {/* a copy of the slide under it, which is what is read out */}
              <img
                alt=""
                className="absolute top-0 left-0 z-20 w-full"
                ref={imgRef}
              />
            </>
          )}
        </div>
      </FitWidth>
    </figure>
  );
}
