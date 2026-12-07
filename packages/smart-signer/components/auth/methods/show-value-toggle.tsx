/* The eye button at the end of a secret field: shows or hides what the field holds */
import { Button } from '@hive/ui';
import { Icons } from '@hive/ui/components/icons';

type Props = {
  /** Whether the field shows its value */
  shown: boolean;
  onToggle: () => void;
  /** What the button does when pressed, as "Show password": its name, which stays while pressed */
  label: string;
};

export default function ShowValueToggle({ shown, onToggle, label }: Props) {
  return (
    <Button
      variant="ghost"
      className="absolute right-2 top-1/2 h-7 w-7 -translate-y-1/2 p-1 hover:bg-transparent"
      aria-label={label}
      aria-pressed={shown}
      onClick={onToggle}
    >
      {shown ? <Icons.eyeOff /> : <Icons.eye />}
    </Button>
  );
}
