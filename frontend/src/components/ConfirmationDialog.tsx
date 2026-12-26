import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalBody,
  ModalFooter,
} from './ui/Modal';

export interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  description: string;
  irreversible?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  isPending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationDialog({
  open,
  title,
  description,
  irreversible = false,
  confirmLabel,
  cancelLabel,
  isPending = false,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onCancel]);

  const resolvedConfirmLabel = confirmLabel ?? t('common.confirm', 'Confirm');
  const resolvedCancelLabel = cancelLabel ?? t('common.cancel', 'Cancel');

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCancel();
        }
      }}
    >
      <ModalContent>
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
          <ModalDescription>{description}</ModalDescription>
        </ModalHeader>

        <ModalBody>
          {irreversible && (
            <div
              role="alert"
              className="rounded-md border border-status-danger/40 bg-status-danger/10 p-3 text-sm text-status-danger"
            >
              {t(
                'confirmation.irreversibleWarning',
                'This action cannot be undone. Please review the details before confirming.',
              )}
            </div>
          )}
        </ModalBody>

        <ModalFooter>
          <button
            type="button"
            onClick={onCancel}
            disabled={isPending}
            className="rounded-md border border-border-default bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            {resolvedCancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isPending}
            aria-busy={isPending}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-status-danger px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-status-danger/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPending && (
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
              />
            )}
            {isPending
              ? t('common.processing', 'Processing…')
              : resolvedConfirmLabel}
          </button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default ConfirmationDialog;