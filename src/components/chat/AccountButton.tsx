// Account button at the bottom of the sidebar. Shows avatar + name when
// signed in (with a dropdown for Profile / Sign out), or a "Sign in" button.

import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { LogIn, LogOut, User as UserIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useProfile } from "@/lib/useProfile";
import { ProfileDialog } from "./ProfileDialog";

export function AccountButton() {
  const { user, signOut, loading } = useAuth();
  const { profile } = useProfile();
  const [profileOpen, setProfileOpen] = useState(false);

  if (loading) return null;

  if (!user) {
    return (
      <Link to="/auth" className="block">
        <Button
          variant="ghost"
          className="h-9 w-full justify-start gap-2 px-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent"
        >
          <LogIn className="h-4 w-4" />
          Sign in to sync
        </Button>
      </Link>
    );
  }

  const name = profile?.display_name || user.email?.split("@")[0] || "Account";
  const initials = name
    .split(/[\s@.]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join("");

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="h-10 w-full justify-start gap-2 px-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[10px] font-semibold uppercase text-muted-foreground">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
              ) : (
                initials || "?"
              )}
            </span>
            <span className="truncate text-left">{name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
            {user.email}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setProfileOpen(true)}>
            <UserIcon className="mr-2 h-4 w-4" />
            Edit profile
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={async () => {
              await signOut();
              toast.success("Signed out");
            }}
          >
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </>
  );
}
