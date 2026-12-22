"use client";

import { useLayoutEffect, useRef } from "react";
import { Tabs, TabsList, TabsTrigger } from "@ui/components/tabs";
import { useTranslation } from "@/blog/i18n/client";
import { useVisualViewportTop } from "./hooks/use-visual-viewport-top";

export type PhoneEditorTab = "write" | "preview";

/**
 * On the element holding the tabs and both panels: the height of the stuck tabs (their h-12), which
 * the editor toolbar sticks below.
 */
export const PHONE_EDITOR_TABS_HEIGHT_CLASS = "max-md:[--post-editor-tabs-height:3rem]";
/**
 * On each panel: scrolling up to a panel brings back the full site header (4rem), with the tabs
 * stuck below it.
 */
export const PHONE_EDITOR_PANEL_CLASS = "max-md:scroll-mt-[calc(4rem+var(--post-editor-tabs-height,0px))]";

const isPhoneEditorTab = (value: string): value is PhoneEditorTab =>
  value === "write" || value === "preview";

interface PostEditorPhoneTabsProps {
  tab: PhoneEditorTab;
  onTabChange: (tab: PhoneEditorTab) => void;
  formId: string;
  previewId: string;
}

/**
 * Write / Preview switch of the post editor below `md`, where the form and the
 * preview take turns instead of stacking. The panels stay mounted and are
 * hidden with CSS, so the editor keeps its state and the wider layouts
 * show both. The tabs stick below the site header (and, with the keyboard
 * open, at the top of the visual viewport, unless that is too short to leave room for the text)
 * and each tab returns to the page
 * position it was left at; a tab opened for the first time starts at its top.
 */
export function PostEditorPhoneTabs({ tab, onTabChange, formId, previewId }: PostEditorPhoneTabsProps) {
  const { t } = useTranslation("common_blog");
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef<Partial<Record<PhoneEditorTab, number>>>({});
  const switchedRef = useRef(false);
  useVisualViewportTop(rootRef);

  const handleValueChange = (value: string) => {
    if (!isPhoneEditorTab(value) || value === tab) return;
    scrollPositions.current[tab] = window.scrollY;
    switchedRef.current = true;
    onTabChange(value);
  };

  // Before paint, once the new panel is shown, so the page never shows it at the old tab's position
  useLayoutEffect(() => {
    if (!switchedRef.current) return;
    switchedRef.current = false;
    const saved = scrollPositions.current[tab];
    if (saved !== undefined) {
      window.scrollTo({ top: saved, behavior: "instant" });
      return;
    }
    const panel = document.getElementById(tab === "write" ? formId : previewId);
    const root = rootRef.current;
    if (panel && root && panel.getBoundingClientRect().top < root.getBoundingClientRect().bottom) {
      panel.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [tab, formId, previewId]);

  return (
    <Tabs
      ref={rootRef}
      value={tab}
      onValueChange={handleValueChange}
      className="not-data-viewport-short:sticky top-[max(var(--site-header-offset,4rem),var(--visual-viewport-top,0px))] z-30 h-12 bg-background py-1 transition-[top] duration-500 ease-in-out data-viewport-panned:transition-none md:hidden"
    >
      <TabsList className="grid w-full grid-cols-2" data-testid="editor-phone-tabs">
        <TabsTrigger value="write" aria-controls={formId} data-testid="editor-phone-tab-write">
          {t("submit_page.write_tab")}
        </TabsTrigger>
        <TabsTrigger value="preview" aria-controls={previewId} data-testid="editor-phone-tab-preview">
          {t("submit_page.preview_tab")}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
