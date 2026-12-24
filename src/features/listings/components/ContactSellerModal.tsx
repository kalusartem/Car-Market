import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { errorMessage } from "../../../lib/errors";

type Props = {
  open: boolean;
  onClose: () => void;
  listingId: string;
  sellerId: string;
};

export function ContactSellerModal({
  open,
  onClose,
  listingId,
  sellerId,
}: Props) {
  // ✅ hooks are always called; render can be conditional
  const { data: userId } = useQuery({
    queryKey: ["auth-user-id"],
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error) return null;
      return data?.user?.id ?? null;
    },
    staleTime: 30_000,
  });

  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);

  // The dialog stays mounted, so the last notice would still be there the next time it opens.
  const close = () => {
    setNotice(null);
    onClose();
  };

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  });
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    messageRef.current?.focus();
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => {
      window.removeEventListener("keydown", listener);
      opener?.focus();
    };
  }, [open]);

  const send = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Please sign in to contact sellers.");
      if (!listingId) throw new Error("Missing listing id.");
      if (!message.trim()) throw new Error("Please enter a message.");

      const { error } = await supabase.from("inquiries").insert({
        listing_id: listingId,
        buyer_id: userId,
        seller_id: sellerId,
        message: message.trim(),
      });

      if (error) throw error;
      return true;
    },
    onSuccess: () => {
      setNotice("Message sent!");
      setMessage("");
      // close after a moment; keep it simple + reliable
      setTimeout(close, 600);
    },
    onError: (e: unknown) => {
      setNotice(errorMessage(e, "Could not send message."));
    },
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-overlay px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="contact-title"
      onMouseDown={(e) => {
        // click outside closes
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-line bg-bg p-5 text-fg shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="contact-title" className="text-lg font-semibold">Contact seller</h2>
            <p className="text-sm text-subtle mt-1">
              Send a message to the seller about this listing.
            </p>
          </div>
          <button
            className="text-muted hover:text-fg"
            onClick={close}
            type="button"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {notice ? (
          <div role="status" className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-fg">
            {notice}
          </div>
        ) : null}

        <div className="mt-4">
          <label htmlFor="contact-message" className="text-sm text-muted">Message</label>
          <textarea
            id="contact-message"
            ref={messageRef}
            className="input mt-2 min-h-[120px]"
            placeholder={
              userId
                ? "Hi! Is this still available? Can we schedule a time to see it?"
                : "Please sign in to send a message."
            }
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={send.isPending}
          />
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            className="btn-secondary"
            onClick={close}
            type="button"
            disabled={send.isPending}
          >
            Cancel
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              setNotice(null);
              if (!userId) {
                setNotice("Please sign in to contact sellers.");
                return;
              }
              send.mutate();
            }}
            type="button"
            disabled={send.isPending}
          >
            {send.isPending ? "Sending…" : "Send message"}
          </button>
        </div>
      </div>
    </div>
  );
}
