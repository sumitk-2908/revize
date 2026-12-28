"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/app/lib/api/core";

export type AiAccount = { id: string; controller: AbortController };

export function useAiAccount() {
    const [account, setAccount] = useState<AiAccount | null>();

    useEffect(() => {
        let active: AiAccount | null = null;
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            if (active && active.id === session?.user.id) return;
            active?.controller.abort();
            active = session?.user ? { id: session.user.id, controller: new AbortController() } : null;
            setAccount(active);
        });
        return () => {
            active?.controller.abort();
            subscription.unsubscribe();
        };
    }, []);

    return account;
}
