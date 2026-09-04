"use client";

import { Button } from "@/components/ui";

/** Opens the browser print dialog — the receipt/invoice CSS handles the rest. */
export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <Button type="button" variant="primary" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
