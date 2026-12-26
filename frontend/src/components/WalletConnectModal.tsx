"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from "@/components/ui/Modal";
import { useTranslation } from "@/lib/i18n/useTranslation";
import { markWalletConnected, registerWalletGuideHost } from "@/lib/wallet/connect-guide";

const WALLET_OPTIONS = [
  {
    name: "Freighter",
    href: "https://www.freighter.app/",
    descriptionKey: "wallet.guideFreighterBody",
  },
  {
    name: "Albedo",
    href: "https://albedo.link/",
    descriptionKey: "wallet.guideAlbedoBody",
  },
] as const;

/**
 * Explains Stellar wallets to visitors who have never connected one. Mounted
 * once in the root layout and opened by the connect functions through
 * `@/lib/wallet/connect-guide`.
 */
export function WalletConnectModal() {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const resolveRef = useRef<((proceed: boolean) => void) | null>(null);

  useEffect(() => {
    const unregister = registerWalletGuideHost(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRef.current?.(false);
          resolveRef.current = resolve;
          setIsOpen(true);
        }),
    );
    return () => {
      unregister();
      resolveRef.current?.(false);
      resolveRef.current = null;
    };
  }, []);

  const close = (proceed: boolean) => {
    setIsOpen(false);
    resolveRef.current?.(proceed);
    resolveRef.current = null;
  };

  const handleSkip = () => {
    markWalletConnected();
    close(true);
  };

  return (
    <Modal open={isOpen} onOpenChange={(open) => !open && close(false)}>
      <ModalContent className="max-h-[90vh] flex flex-col" mobileFullScreen={false}>
        <ModalHeader>
          <ModalTitle>{t("wallet.guideTitle")}</ModalTitle>
          <ModalDescription>{t("wallet.guideSubtitle")}</ModalDescription>
        </ModalHeader>

        <ModalBody className="flex-1 space-y-6">
          <section aria-labelledby="wallet-guide-what">
            <h3 id="wallet-guide-what" className="text-sm font-semibold text-text-primary">
              {t("wallet.guideWhatTitle")}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-text-secondary">
              {t("wallet.guideWhatBody")}
            </p>
          </section>

          <section aria-labelledby="wallet-guide-options">
            <h3 id="wallet-guide-options" className="text-sm font-semibold text-text-primary">
              {t("wallet.guideOptionsTitle")}
            </h3>
            <ul className="mt-2 space-y-3">
              {WALLET_OPTIONS.map((wallet) => (
                <li key={wallet.name}>
                  <a
                    href={wallet.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-4 rounded-lg border border-border-default bg-elevated px-4 py-3 transition-colors hover:border-border-hover"
                  >
                    <span>
                      <span className="block text-sm font-semibold text-text-primary">
                        {wallet.name}
                      </span>
                      <span className="block text-xs text-text-secondary">
                        {t(wallet.descriptionKey)}
                      </span>
                    </span>
                    <ExternalLink size={16} aria-hidden="true" className="shrink-0 text-gold" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </ModalBody>

        <ModalFooter>
          <button
            type="button"
            onClick={handleSkip}
            className="rounded-lg bg-gold px-4 py-2 font-medium text-text-inverse transition-colors hover:bg-gold-hover"
          >
            {t("wallet.guideSkip")}
          </button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
