import { DemoBoot } from "./admin/_demo/DemoBoot";

/** Admin portal shell. In demo mode (NEXT_PUBLIC_DEMO_MODE=1) DemoBoot shows a banner and serves sample data. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <DemoBoot />
      {children}
    </>
  );
}
