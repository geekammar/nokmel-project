"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, useSyncExternalStore, type FormEvent, type RefObject } from "react";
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
  resetOperation?: () => void;
  onSuccess?: (result: T) => void;
  conflict: () => Promise<boolean>;
  conflictMessage: string;
  refreshFailedMessage: string;
  postWriteRefreshFailedMessage?: string;
  networkMessage: string;
};

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function useDiscoveryReady() {
  return useSyncExternalStore(subscribe, clientReady, serverReady);
}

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
  const ready = useDiscoveryReady();
  const recovery = useRef<(() => Promise<boolean>) | null>(null);

  async function retryRefresh() {
    if (!recovery.current || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      if (await recovery.current()) {
        recovery.current = null;
        setBlocked(false);
        router.refresh();
      }
    } finally {
      inFlight.current = false;
      setPending(false);
      setFocusToken((value) => value + 1);
    }
  }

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
      options.resetOperation?.();
      setNotice(options.success(result));
      if (options.after) {
        const refreshed = await options.after(result);
        if (!refreshed) {
          recovery.current = async () => {
            if (!await options.after?.(result)) return false;
            options.onSuccess?.(result);
            setError(null);
            return true;
          };
          setBlocked(true);
          setError(options.postWriteRefreshFailedMessage ?? options.refreshFailedMessage);
          setFocusToken((value) => value + 1);
          return result;
        }
      }
      options.onSuccess?.(result);
      setFocusToken((value) => value + 1);
      router.refresh();
      return result;
    } catch (caught) {
      if (stepUp.handleError(caught)) return undefined;
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code !== "network" && code !== "internal") options.resetOperation?.();
      if (code === "stale_revision" || code === "conflict") {
        const refreshed = await options.conflict();
        recovery.current = refreshed ? null : async () => {
          if (!await options.conflict()) return false;
          setError(options.conflictMessage);
          return true;
        };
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
    stepUp.reset();
  }, [stepUp]);

  return {
    blocked,
    error,
    focusToken,
    notice,
    pending,
    ready,
    retryRefresh,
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

export function useDiscoveryRecordTarget() {
  const trigger = useRef<HTMLButtonElement>(null);
  const [target, setTarget] = useState<{ id: string; command: "correct" | "retract" }>();
  return {
    trigger,
    target,
    select(event: FormEvent<HTMLFormElement>, id: string, command: "correct" | "retract") {
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      trigger.current = submitter instanceof HTMLButtonElement ? submitter : null;
      setTarget({ id, command });
    },
    matches(id: string, command: "correct" | "retract") {
      return target?.id === id && target.command === command;
    },
  };
}
