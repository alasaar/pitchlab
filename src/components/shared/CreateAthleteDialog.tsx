"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, UserRoundPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AthleteDTO, Side } from "@/lib/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (athlete: AthleteDTO) => void;
}

/** Inline create-athlete dialog shared by the Topbar switcher and the palette. */
export function CreateAthleteDialog({ open, onOpenChange, onCreated }: Props) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [foot, setFoot] = useState<Side>("right");
  const [height, setHeight] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) {
      toast.error("Give the athlete a name first.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/athletes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          dominantFoot: foot,
          heightCm: height ? Number(height) : undefined,
        }),
      });
      const data = (await res.json()) as AthleteDTO | { error: string };
      if (!res.ok || "error" in data) throw new Error("error" in data ? data.error : "Could not create athlete");
      toast.success(`${data.name} joined the lab`);
      onCreated?.(data);
      onOpenChange(false);
      setName("");
      setHeight("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create athlete");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserRoundPlus className="size-4 text-primary" />
            New athlete
          </DialogTitle>
          <DialogDescription>
            Height calibrates plant-offset and ball-speed estimates.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-1">
          <div className="grid gap-2">
            <Label htmlFor="athlete-name">Name</Label>
            <Input
              id="athlete-name"
              autoFocus
              value={name}
              placeholder="e.g. Salem"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Dominant foot</Label>
              <Select value={foot} onValueChange={(v) => setFoot(v as Side)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="right">Right</SelectItem>
                  <SelectItem value="left">Left</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="athlete-height">Height (cm)</Label>
              <Input
                id="athlete-height"
                type="number"
                min={100}
                max={230}
                value={height}
                placeholder="175"
                onChange={(e) => setHeight(e.target.value)}
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || !name.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <UserRoundPlus className="size-4" />}
            Add athlete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
