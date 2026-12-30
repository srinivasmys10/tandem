import { Component, type ErrorInfo, type ReactNode } from 'react';
import { recordErrorCategory } from '../lib/errorLog';

interface ViewErrorBoundaryProps {
  children: ReactNode;
  /** Short name of the section or dialog being loaded, used in the message. */
  label?: string;
  /** Optional reload hook (tests or hosts); defaults to reloading the page. */
  onReload?: () => void;
}

interface ViewErrorBoundaryState {
  failed: boolean;
}

/**
 * Catches rejected lazy imports (for example a chunk that failed to download
 * after a deploy) and offers a reload instead of leaving a blank app.
 */
export class ViewErrorBoundary extends Component<ViewErrorBoundaryProps, ViewErrorBoundaryState> {
  state: ViewErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ViewErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordErrorCategory('render');
    // Keep the failure visible in the console for debugging without crashing.
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('Tandem failed to load a section', error, info.componentStack);
    }
  }

  private reload = (): void => {
    if (this.props.onReload) this.props.onReload();
    else if (typeof window !== 'undefined') window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const what = this.props.label ? `${this.props.label} didn’t load` : 'This section didn’t load';
    return (
      <section className="shell view-error" role="alert">
        <p className="eyebrow">Couldn’t load</p>
        <h2>{what}</h2>
        <p>
          Check your connection, then reload the page to try downloading this part of Tandem again.
        </p>
        <button type="button" className="button-primary button-compact" onClick={this.reload}>
          Reload
        </button>
      </section>
    );
  }
}
