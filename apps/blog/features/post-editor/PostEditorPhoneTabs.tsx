"use client";

import { useRef } from "react";
import { Tabs, TabsList, TabsTrigger } from "@ui/components/tabs";
import { useTranslation } from "@/blog/i18n/client";

export type PhoneEditorTab = "write" | "preview";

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
 * show both.
 */
export function PostEditorPhoneTabs({ tab, onTabChange, formId, previewId }: PostEditorPhoneTabsProps) {
  const { t } = useTranslation("common_blog");
  const listRef = useRef<HTMLDivElement>(null);

  const handleValueChange = (value: string) => {
    if (!isPhoneEditorTab(value)) return;
    onTabChange(value);
    // After a long text the tabs may be far above; bring the new panel's top back.
    if (listRef.current && listRef.current.getBoundingClientRect().top < 0) {
      listRef.current.scrollIntoView({ block: "start" });
    }
  };

  return (
    <Tabs value={tab} onValueChange={handleValueChange} className="md:hidden">
      <TabsList ref={listRef} className="grid w-full scroll-mt-20 grid-cols-2" data-testid="editor-phone-tabs">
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
