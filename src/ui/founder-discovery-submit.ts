"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, type RefObject } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import { ApiClientError } from "./api";
import { errorMessage } from "./error-message";
import { useFounderStepUp } from "./founder-step-up";

type Options<T> = {
  errors: IdentityCopy["errors"];
  trigger: RefObject<HTMLButtonElement | null>;
  /** Verifies an authoritative read before the success state is claimed. */
  after?: (result: T) => Promise<boolean>;
  success: (result: T) => string;
  onSuccess?: (result: T) => void;
  conflict: () => Promise<boolean>;
  conflictMessage: string;
  refreshFailedMessage: string;
  networkMessage: string;
};

/**
 * Deliberate, single-flight command submission. A form that needs step-up
 * keeps its input and requires the founder to submit again; nothing is replayed
 * automatically. Failed refreshes block further actions instead of implying
 * that stale data is current.
 */
export function useDiscoverySubmit<T>(options: Options<T>) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const stepUp = useFounderStepUp(options.trigger);

  const run = useCallback(async (request: () => Promise<T>) => {
    if (inFlight.current) return undefined;
    if (blocked) {
      setFocusToken((value) => value + 1);
      return undefined;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    setNotice(null);
    stepUp.reset();
    try {
      const result = await request();
      if (options.after) {
        const refreshed = await options.after(result);
        if (!refreshed) {
          setBlocked(true);
          setError(options.refreshFailedMessage);
          setFocusToken((value) => value + 1);
          return result;
        }
      }
      options.onSuccess?.(result);
      setNotice(options.success(result));
      setFocusToken((value) => value + 1);
      router.refresh();
      return result;
    } catch (caught) {
      if (stepUp.handleError(caught)) return undefined;
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code === "stale_revision" || code === "conflict") {
        const refreshed = await options.conflict();
        setBlocked(!refreshed);
        setError(refreshed ? options.conflictMessage : options.refreshFailedMessage);
        setFocusToken((value) => value + 1);
        if (refreshed) router.refresh();
        return undefined;
      }
      setError(code === "network" ? options.networkMessage : errorMessage(options.errors, code));
      setFocusToken((value) => value + 1);
      return undefined;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [blocked, options, router, stepUp]);

  const resetStatus = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  return {
    blocked,
    error,
    focusToken,
    notice,
    pending,
    run,
    resetStatus,
    stepUp,
  } as const;
}

/**
 * Reuse the operation key only for an identical retry of the same deliberate
 * command. Changing the payload produces a new key; success clears it.
 */
export function useOperationKey() {
  const current = useRef<{ payload: string; key: string } | null>(null);
  return {
    keyFor(payload: unknown): string {
      const serialized = JSON.stringify(payload);
      if (!current.current || current.current.payload !== serialized) {
        current.current = { payload: serialized, key: crypto.randomUUID() };
      }
      return current.current.key;
    },
    reset() {
      current.current = null;
    },
  } as const;
}
