import { runScheduled } from "~/lib/automations/run";
import { route } from "~/server/router";

/*
  The Worker's entrypoint, in place of the adapter's: Astro builds the pages
  and never runs in production (ADR 0016). Only `/api/*` and `/auth/*` reach
  it (`run_worker_first`), and `~/server/router` answers those.

  Under `astro dev` there are no page files yet, so every other address is
  handed to Astro to render. `import.meta.env.DEV` is false in a build, so the
  import and Astro's runtime are left out of the bundle.
*/
export default {
  async fetch(request, env, ctx) {
    if (
      import.meta.env.DEV &&
      !/^\/(api|auth)(\/|$)/.test(new URL(request.url).pathname)
    ) {
      const { handle } = await import("@astrojs/cloudflare/handler");
      return handle(request, env, ctx);
    }
    return route(request);
  },

  /*
    not async: `waitUntil` is what keeps the isolate alive for the run, and
    awaiting here as well would only make the tick wait on work cloudflare is
    already tracking
  */
  scheduled(controller, env, ctx) {
    ctx.waitUntil(runScheduled(controller, env));
  },
} satisfies ExportedHandler<Env>;
