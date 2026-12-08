/* Lets a dialog around the sign-in form take its name and description from the heading of the step shown */
import { createContext, useId, useMemo, useState } from 'react';

export interface StepHeadingTarget {
  /** Given to the text of the shown step's title */
  titleId: string;
  /** Given to the shown step's description */
  descriptionId: string;
  /** Called with the shown step's title when it mounts, with null when it unmounts */
  titleRef: (element: HTMLElement | null) => void;
}

export const StepHeadingContext = createContext<StepHeadingTarget | null>(null);

/**
 * For a dialog holding `SignInForm`: provide `target` through `StepHeadingContext` around the form and
 * spread `contentProps` on the dialog's content. While a step's title is shown (`shown`), they point the
 * dialog's `aria-labelledby` and `aria-describedby` at that step's title and description; while the
 * form loads, `contentProps` is empty and the dialog keeps its own title.
 */
export function useStepHeading() {
  const titleId = useId();
  const descriptionId = useId();
  const [title, setTitle] = useState<HTMLElement | null>(null);
  const target = useMemo<StepHeadingTarget>(
    () => ({ titleId, descriptionId, titleRef: setTitle }),
    [titleId, descriptionId]
  );
  const shown = title !== null;
  const contentProps = shown ? { 'aria-labelledby': titleId, 'aria-describedby': descriptionId } : {};
  return { target, shown, contentProps };
}
