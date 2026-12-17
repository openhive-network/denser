'use client';

import * as React from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';
import { cn } from '@ui/lib/utils';
import { useLocaleDirection } from '@ui/components/locale-context';

interface SliderProps extends React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> {
  dataTestId?: string;
  /** The thumb is the element with role="slider": name it and phrase its value for assistive tech. */
  thumbAriaLabel?: string;
  thumbAriaValueText?: string;
}

const Slider = React.forwardRef<React.ElementRef<typeof SliderPrimitive.Root>, SliderProps>(
  ({ className, dataTestId, thumbAriaLabel, thumbAriaValueText, dir, ...props }, ref) => {
    const localeDirection = useLocaleDirection();
    return (
      <SliderPrimitive.Root
        ref={ref}
        className={cn('relative flex w-full touch-none select-none items-center', className)}
        dir={dir ?? localeDirection}
        {...props}
      >
        <SliderPrimitive.Track className="relative h-2 w-full grow overflow-hidden rounded-full bg-secondary" data-testid={`${dataTestId}-track`}>
          <SliderPrimitive.Range className="absolute h-full bg-primary" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          className="block h-5 w-5 rounded-full border-2 border-primary bg-background ring-offset-background transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
          data-testid={`${dataTestId}-thumb`}
          aria-label={thumbAriaLabel}
          aria-valuetext={thumbAriaValueText}
        />
      </SliderPrimitive.Root>
    );
  }
);
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
