import type { ReadonlySignal } from "@preact/signals";
import { requestWithNotice } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import type { AppApi } from "../state/appApi";
import { copyNameItem, copyPathItem, copyTitleItem, type CopyText } from "../ui/copyText";
import type { MenuItem } from "../ui/menuModel";

/** The capability the server lists only for a browser on the server machine, while it has a desktop to open it in. */
export const SHOW_IN_FILE_MANAGER_CAPABILITY = "api.showInFileManager";

/** A library item's file, as a menu's file items act on it. */
export interface MenuFile {
  itemId: string;
  /** Its full path. */
  path: string;
  /** Its file name, which Copy name copies, and which the popups but Copy title's name on their second line. */
  name: string;
  /**
   * The name the app shows for the item, its title or else its file name without the extension, which Copy title
   * copies. A menu that names the item gives it, and one about the file alone, such as duplicate review's, doesn't.
   */
  shownName?: string;
}

/**
 * Where a library item's file is, for the menus that act on it: its shown name, file name, or path is copied, and the
 * server machine's file manager opens at it, for a browser on that machine. Each says so in a Your actions popup with
 * the file's name on its second line, or for Copy title the shown name, and nothing either relays to `last.log` names
 * the file or its path.
 */
export interface FileLocation {
  /**
   * A menu's file items: Copy title and Copy name, while `file` has its shown name, Copy path, on every device, and Show
   * in File Manager while the version check lists it for this browser.
   */
  menuItems(file: MenuFile): MenuItem[];
}

export interface FileLocationOptions {
  api: Pick<AppApi, "post">;
  dialogs: Pick<Dialogs, "notice">;
  notifications: Pick<Notifications, "notify">;
  copyText: CopyText;
  /** What the last version check listed the server offering this browser. */
  capabilities: ReadonlySignal<readonly string[]>;
}

/** The key of a file item's popups, so the next one replaces the one showing. */
const FILE_POPUP_KEY = "path";

export function createFileLocation(options: FileLocationOptions): FileLocation {
  const { api, dialogs, notifications, copyText, capabilities } = options;

  async function showInFileManager(file: MenuFile): Promise<void> {
    const taken = await requestWithNotice(dialogs, "Show in File Manager failed", () =>
      api.post("/api/show-in-file-manager/{itemId}", undefined, { params: { itemId: file.itemId } })
    );
    if (taken) {
      notifications.notify({ kind: "actions", text: "Opened in the file manager.", detail: file.name, key: FILE_POPUP_KEY });
    }
  }

  return {
    menuItems(file) {
      const items =
        file.shownName === undefined
          ? []
          : [copyTitleItem(copyText, file.shownName, FILE_POPUP_KEY), copyNameItem(copyText, file.name, FILE_POPUP_KEY)];
      items.push(copyPathItem(copyText, file.path, file.name, FILE_POPUP_KEY));
      if (capabilities.peek().includes(SHOW_IN_FILE_MANAGER_CAPABILITY)) {
        items.push({ label: "Show in File Manager", icon: "folder_open", onPick: () => void showInFileManager(file) });
      }
      return items;
    }
  };
}
