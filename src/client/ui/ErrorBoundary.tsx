import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../lib/api';

type Props = { readonly where: string; readonly message: string; readonly reloadLabel: string; readonly children: ReactNode };
type State = { readonly failed: boolean };

/** Catches a crash in one part of the game, reports it, and offers a reload instead of a blank post. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError('render', `${this.props.where}${info.componentStack?.split('\n')[1]?.trim() ?? ''}`, error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="pane-state" role="alert">
        <p>{this.props.message}</p>
        <button type="button" className="btn btn-paper btn-small" onClick={() => this.setState({ failed: false })}>
          {this.props.reloadLabel}
        </button>
      </div>
    );
  }
}
