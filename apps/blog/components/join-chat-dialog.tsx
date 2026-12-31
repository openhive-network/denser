import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@ui/components/alert-dialog';
import { useTranslation } from '@/blog/i18n/client';

interface JoinChatDialogProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  username: string;
  onJoin: () => void;
}

/** Asks `username` before the chat first signs them in, which creates the chat account of one who has none */
export function JoinChatDialog({ open, setOpen, username, onJoin }: JoinChatDialogProps) {
  const { t } = useTranslation('common_blog');
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent className="flex flex-col gap-8 sm:rounded-r-xl" data-testid="join-chat-dialog">
        <AlertDialogHeader className="gap-2">
          <AlertDialogTitle>{t('chat_widget.join_title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('chat_widget.join_description', { username })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-row-reverse">
          <AlertDialogCancel className="hover:text-red-800" data-testid="join-chat-dialog-cancel">
            {t('chat_widget.join_cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            autoFocus
            className="rounded-none bg-gray-800 text-base text-white shadow-lg shadow-destructive hover:bg-destructive hover:shadow-gray-800"
            onClick={onJoin}
            data-testid="join-chat-dialog-ok"
          >
            {t('chat_widget.join_confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
