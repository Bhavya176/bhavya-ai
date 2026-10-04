// Profile hook: reads + updates the public.profiles row for the current user.
// Avatar uploads go to the 'avatars' storage bucket under {userId}/...

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./auth";

export interface Profile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
}

export function useProfile() {
  const { user } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) {
      setProfile(null);
      return;
    }
    setLoading(true);
    const { data } = await supabase
      .from("profiles")
      .select("id, display_name, avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    setProfile(data ?? { id: user.id, display_name: null, avatar_url: null });
    setLoading(false);
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const updateProfile = useCallback(
    async (patch: { display_name?: string; avatar_url?: string | null }) => {
      if (!user) return;
      const row = {
        id: user.id,
        display_name: patch.display_name ?? profile?.display_name ?? null,
        avatar_url:
          patch.avatar_url !== undefined ? patch.avatar_url : (profile?.avatar_url ?? null),
      };
      const { error } = await supabase.from("profiles").upsert(row, { onConflict: "id" });
      if (error) throw error;
      setProfile((p) => ({
        ...(p ?? { id: user.id, display_name: null, avatar_url: null }),
        ...row,
      }));
    },
    [user, profile],
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<string> => {
      if (!user) throw new Error("Not signed in");
      const ext = file.name.split(".").pop()?.toLowerCase() || "png";
      const path = `${user.id}/avatar-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("avatars")
        .upload(path, file, { upsert: true, cacheControl: "3600" });
      if (upErr) throw upErr;
      const { data } = supabase.storage.from("avatars").getPublicUrl(path);
      const url = data.publicUrl;
      await updateProfile({ avatar_url: url });
      return url;
    },
    [user, updateProfile],
  );

  return { profile, loading, refresh, updateProfile, uploadAvatar };
}
