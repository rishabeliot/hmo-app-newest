import { redirect } from "next/navigation";

/** Old edit URL — editing now happens on the event's tabs. */
export default async function EditEventRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/admin/events/${id}?tab=details`);
}
