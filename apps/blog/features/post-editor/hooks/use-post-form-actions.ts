"use client";

import { Dispatch, MutableRefObject, RefObject, SetStateAction, useCallback, useEffect, useRef } from "react";
import { UseFormReturn } from "react-hook-form";
import { useRouter } from "next/navigation";
import { createAsset, createPermlink } from "@transaction/lib/utils";
import { getPostPath } from "@transaction/lib/post-category";
import { getLogger } from "@ui/lib/logging";
import { Entry } from "@hive/common-hiveio-packages/wax";
import { parseTags } from "@/blog/features/post-editor/lib/utils";
import { hasFailedUploadPlaceholder } from "@/blog/features/post-editor/lib/image-markdown";
import { toBroadcastBeneficiaries } from "@/blog/features/post-editor/lib/broadcast-beneficiaries";
import { usePostMutation } from "@/blog/features/post-editor/hooks/use-post-mutation";
import { AccountFormValues } from "@/blog/features/post-editor/types";

const logger = getLogger("app");

interface UsePostFormActionsParams {
  form: UseFormReturn<AccountFormValues>;
  username: string;
  editMode: boolean;
  post_s?: Entry;
  selectedImg: string;
  reputation: number;
  defaultValues: AccountFormValues;
  watchedValues: AccountFormValues;
  storedPost: AccountFormValues;
  storePost: (value: AccountFormValues) => void;
  removePost: () => void;
  hasHydratedRef: MutableRefObject<boolean>;
  hasSubmittedRef: MutableRefObject<boolean>;
  previewContent: string | undefined;
  setPreviewContent: Dispatch<SetStateAction<string | undefined>>;
  setEditMode?: Dispatch<SetStateAction<boolean>>;
  refreshPage?: () => void;
  setIsSubmitting: (submitting: boolean) => void;
  setCancelDialogOpen: Dispatch<SetStateAction<boolean>>;
  btnRef: RefObject<HTMLButtonElement | null>;
  settleProxyAuth: () => Promise<void>;
}

export function usePostFormActions({
  form,
  username,
  editMode,
  post_s,
  selectedImg,
  reputation,
  defaultValues,
  watchedValues,
  storedPost,
  storePost,
  removePost,
  hasHydratedRef,
  hasSubmittedRef,
  setPreviewContent,
  setEditMode,
  refreshPage,
  setIsSubmitting,
  setCancelDialogOpen,
  btnRef,
  settleProxyAuth,
}: UsePostFormActionsParams) {
  const router = useRouter();
  const postMutation = usePostMutation();

  // Ref always holds the latest editor value (updated immediately, even before debounced form sync)
  const latestPostAreaRef = useRef(storedPost.postArea || defaultValues.postArea);
  const postAreaSyncTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const storeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A retry after a failed publish keeps the permlink, so the same transaction is sent again, or, once the
  // first one applied, the post is edited; a new permlink would be prefixed and publish a second post
  const retriedPermlinkRef = useRef<string | null>(null);

  // Debounce form.setValue for postArea to avoid re-rendering entire PostForm on every keystroke.
  const handlePostAreaChange = useCallback(
    (value: string) => {
      latestPostAreaRef.current = value;
      setPreviewContent(value);
      clearTimeout(postAreaSyncTimerRef.current);
      postAreaSyncTimerRef.current = setTimeout(() => {
        form.setValue("postArea", value);
      }, 300);
    },
    [form]
  );

  // Auto-save debounce
  useEffect(() => {
    if (hasSubmittedRef.current) return;
    if (!hasHydratedRef.current) return;
    clearTimeout(storeTimerRef.current);
    storeTimerRef.current = setTimeout(() => {
      storePost(watchedValues);
    }, 500);
    return () => clearTimeout(storeTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...Object.values(watchedValues)]);

  async function onSubmit(data: AccountFormValues) {
    // Flush pending debounce - use the latest editor value which may not have synced to form yet
    clearTimeout(postAreaSyncTimerRef.current);
    const postBody = latestPostAreaRef.current || data.postArea;
    if (hasFailedUploadPlaceholder(postBody)) {
      form.setValue("postArea", postBody);
      return;
    }

    const tags = parseTags(data.tags);
    const maxAcceptedPayout = await createAsset((data.maxAcceptedPayout * 1000).toString(), "HBD");
    const postPermlink = retriedPermlinkRef.current ?? (await createPermlink(data?.title ?? "", username));
    const permlinInEditMode = post_s?.permlink;

    let newPercentHbd = data.payoutType ? (data.payoutType === "100%" ? 0 : 10000) : 10000;
    const newMaxPayout = data.maxAcceptedPayout;
    let rewardOptionsChanged = false;

    if (editMode && post_s) {
      const originalPercentHbd = post_s.percent_hbd;
      const originalMaxPayout = parseFloat(post_s.max_accepted_payout);

      if (newMaxPayout === 0) {
        newPercentHbd = Math.min(newPercentHbd, originalPercentHbd);
      }

      newPercentHbd = Math.min(newPercentHbd, originalPercentHbd);

      const percentHbdChanged = newPercentHbd < originalPercentHbd;
      const maxPayoutChanged = newMaxPayout < originalMaxPayout;

      rewardOptionsChanged = percentHbdChanged || maxPayoutChanged;
    }

    try {
      if (btnRef.current) {
        btnRef.current.disabled = true;
      }
      const postParams = {
        permlink: editMode && permlinInEditMode ? permlinInEditMode : postPermlink,
        title: data.title,
        body: postBody,
        category: data.category,
        summary: data.postSummary,
        altAuthor: data.author,
        image: selectedImg,
        reputation,
        editMode,
        percentHbd: newPercentHbd,
        maxAcceptedPayout,
        tags,
        beneficiaries: toBroadcastBeneficiaries(data.beneficiaries),
        rewardOptionsChanged,
      };
      try {
        // Keychain answers one request at a time: signing while the preview's token prompt is open fails both
        await settleProxyAuth();
        if (!editMode) retriedPermlinkRef.current = postPermlink;
        await postMutation.mutateAsync(postParams);
      } catch {
        // usePostMutation has reported the failure
        setIsSubmitting(false);
        if (btnRef.current) {
          btnRef.current.disabled = false;
        }
        return;
      }

      hasSubmittedRef.current = true;
      retriedPermlinkRef.current = null;
      removePost();
      latestPostAreaRef.current = defaultValues.postArea;
      form.reset(defaultValues);
      setPreviewContent(undefined);
      if (editMode) {
        if (refreshPage && setEditMode) {
          setIsSubmitting(false);
          setEditMode(!editMode);
          refreshPage();
        }
      } else {
        const postUrl = `${getPostPath(username, postParams.permlink, postParams.category, tags)}?pending=1`;
        await router.push(postUrl, undefined);
      }
      if (btnRef.current) {
        btnRef.current.disabled = false;
      }
    } catch (error) {
      if (btnRef.current) {
        btnRef.current.disabled = false;
      }
      logger.error(error);
    }
  }

  const handleCancel = () => {
    setCancelDialogOpen(true);
  };

  const handleCancelConfirm = () => {
    clearTimeout(postAreaSyncTimerRef.current);
    latestPostAreaRef.current = defaultValues.postArea;
    form.reset(defaultValues);
    removePost();
    if (editMode && setEditMode) {
      setEditMode(false);
    }
    setCancelDialogOpen(false);
  };

  const handleLoadTemplate = (data: AccountFormValues) => {
    clearTimeout(postAreaSyncTimerRef.current);
    latestPostAreaRef.current = data.postArea;
    form.setValue("author", data.author);
    form.setValue("beneficiaries", data.beneficiaries);
    form.setValue("category", data.category);
    form.setValue("maxAcceptedPayout", data.maxAcceptedPayout);
    form.setValue("payoutType", data.payoutType);
    form.setValue("postArea", data.postArea);
    form.setValue("postSummary", data.postSummary);
    form.setValue("tags", data.tags);
    form.setValue("title", data.title);
  };

  return {
    postMutation,
    handlePostAreaChange,
    onSubmit,
    handleCancel,
    handleCancelConfirm,
    handleLoadTemplate,
  };
}
