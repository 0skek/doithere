import { Component, type ReactNode } from 'react';

/**
 * Keeps one broken tool from blanking the page.
 *
 * Two failure kinds are handled differently:
 * - Chunk load failures (a deploy replaced the hashed JS file this tab still
 *   points at, or the network dropped mid-download). A reload fetches the new
 *   HTML and fixes it, so we offer that, and do it automatically once per tab.
 * - Anything else is a bug in the tool. The user's files are still only in this
 *   tab, so we say so and offer a retry that remounts the tool.
 */

const RELOAD_KEY = 'dih:chunk-reload';

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(msg);
}

interface Props {
  toolName: string;
  children: ReactNode;
}
interface State {
  error: unknown;
  attempt: number;
}

export default class ToolErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  componentDidCatch(error: unknown) {
    console.error(`[DoItHere] ${this.props.toolName} crashed:`, error);
    if (isChunkLoadError(error)) {
      try {
        // Reload once automatically; a second failure shows the message instead of looping.
        if (!sessionStorage.getItem(RELOAD_KEY)) {
          sessionStorage.setItem(RELOAD_KEY, '1');
          location.reload();
        }
      } catch {
        /* storage disabled: fall through to the manual button */
      }
    }
  }

  componentDidMount() {
    try {
      sessionStorage.removeItem(RELOAD_KEY);
    } catch {
      /* ignore */
    }
  }

  render() {
    const { error, attempt } = this.state;
    if (!error) return <div key={attempt}>{this.props.children}</div>;

    const stale = isChunkLoadError(error);
    return (
      <div role="alert" className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-line bg-card px-6 pt-8 pb-10 text-center">
        <h2 className="text-lg font-semibold [text-wrap:balance]">
          {stale ? 'This page has a newer version' : `${this.props.toolName} hit a problem`}
        </h2>
        <p className="max-w-[52ch] text-muted [text-wrap:pretty]">
          {stale
            ? 'Part of the tool could not be loaded, usually because the site was just updated or the connection dropped. Reloading fixes it.'
            : 'Nothing was uploaded: your files never left this tab. Try again, or reload the page if it keeps happening.'}
        </p>
        <div className="flex gap-3">
          {!stale && (
            <button type="button" className="btn btn-primary min-h-11 px-5" onClick={() => this.setState({ error: null, attempt: attempt + 1 })}>
              Try again
            </button>
          )}
          <button type="button" className={`btn min-h-11 px-5 ${stale ? 'btn-primary' : ''}`} onClick={() => location.reload()}>
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
