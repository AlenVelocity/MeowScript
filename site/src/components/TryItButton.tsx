"use client";

import { useRouter } from "next/navigation";
import { handOverCode } from "@/lib/try-it";

export function TryItButton({ code }: { code: string }) {
  const router = useRouter();
  const tryIt = () => {
    handOverCode(`${code}\n`);
    router.push("/#playground");
  };
  return (
    <button type="button" onClick={tryIt} className="try-it">
      Try it
    </button>
  );
}
