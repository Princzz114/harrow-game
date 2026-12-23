import { createFileRoute } from "@tanstack/react-router";
import { SnakeyDakey } from "@/components/snakey-dakey";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => ({
    join: typeof search.join === "string" ? search.join.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) : "",
  }),
  component: Home,
});

function Home() {
  const { join } = Route.useSearch();
  return <SnakeyDakey initialJoin={join} />;
}
