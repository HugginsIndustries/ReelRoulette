import { Component, type ComponentChildren } from "preact";
import type { Log } from "../logging/log";
import type { PanelTab } from "../panel/panelLayout";

type Screen =
  | "header"
  | "player"
  | "popups"
  | "panel"
  | "notifications"
  | "menu"
  | "autotag"
  | "admin"
  | "profiles"
  | "dialogs"
  | "measurements"
  | PanelTab;

interface ScreenBoundaryProps {
  /** Names the screen in its `last.log` entry. */
  screen: Screen;
  log: Log;
  children?: ComponentChildren;
}

interface ScreenBoundaryState {
  failed: boolean;
}

/**
 * A screen that throws while rendering stops showing and logs one entry naming it, with the error's type.
 * The other screens keep working.
 */
export class ScreenBoundary extends Component<ScreenBoundaryProps, ScreenBoundaryState> {
  state: ScreenBoundaryState = { failed: false };

  static getDerivedStateFromError(): ScreenBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    void this.props.log.error({ comp: "web.app", op: "RenderScreen", cat: "general", msg: "A screen failed to render.", data: { screen: this.props.screen }, ex: error });
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
