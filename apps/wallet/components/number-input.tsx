import { Input } from '@ui/components';
import React, { useEffect, useState } from 'react';
import { cn } from '@hive/ui/lib/utils';
import { numberInputText, parseNumberInput } from '@/wallet/lib/number-input';

interface NumberInputProps {
  /** NaN while the field is empty or holds no number */
  value: number;
  onChange: (value: number) => void;
  /** Whether the field takes `value`; another value marks the field invalid */
  isValid?: (value: number) => boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  onBlur?: () => void;
}

/** A field for a number that shows the text as typed, so a fraction, a sign or an empty field stays visible. */
export default function NumberInput({
  value,
  onChange,
  isValid,
  className,
  disabled,
  id,
  'aria-label': ariaLabel,
  onBlur
}: NumberInputProps) {
  const [text, setText] = useState(() => numberInputText(value));

  // A value set from outside (a reset) replaces the text, unless the text already reads as it
  useEffect(() => {
    setText((typed) => (Object.is(parseNumberInput(typed), value) ? typed : numberInputText(value)));
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setText(e.target.value);
    onChange(parseNumberInput(e.target.value));
  };
  return (
    <Input
      onBlur={onBlur}
      id={id}
      aria-label={ariaLabel}
      aria-invalid={isValid ? !isValid(value) : undefined}
      inputMode="numeric"
      disabled={disabled}
      value={text}
      onChange={handleChange}
      className={cn('aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive', className)}
    />
  );
}
