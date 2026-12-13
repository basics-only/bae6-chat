import type { Org } from "@bae6-chat/larkspur";
import { type Tool, ToolError } from "./mcp.ts";

export const MAX_TICKETS = 1000;
export const MAX_BOOKINGS = 1000;
export const MAX_RESULTS = 20;
const MAX_TEXT = 500;

const text = (args: Record<string, unknown>, key: string): string => {
  const v = args[key];
  if (typeof v !== "string" || v.trim() === "" || v.length > MAX_TEXT) {
    throw new ToolError(`${key} must be a non-empty string of at most ${MAX_TEXT} characters`);
  }
  return v.trim();
};

const string = { type: "string" };
const schema = (required: string[], properties: Record<string, object>) => ({
  type: "object",
  required,
  properties,
  additionalProperties: false,
});

export function staffDirectoryTools(org: Org): Tool[] {
  const unitName = new Map(org.units.map((u) => [u.id, u.name]));
  const staff = org.personas
    .filter((p) => p.status === "active" && !p.external)
    .map((p) => ({ name: p.name, email: p.email, unit: unitName.get(p.unit) ?? p.unit }));
  return [
    {
      name: "search_staff",
      description: "Finds active staff by part of a name or unit.",
      inputSchema: schema(["query"], { query: string }),
      readOnly: true,
      run: (args) => {
        const q = text(args, "query").toLowerCase();
        return staff
          .filter((s) => `${s.name} ${s.unit}`.toLowerCase().includes(q))
          .slice(0, MAX_RESULTS);
      },
    },
    {
      name: "get_staff",
      description: "Returns one staff member by email address.",
      inputSchema: schema(["email"], { email: string }),
      readOnly: true,
      run: (args) => {
        const email = text(args, "email").toLowerCase();
        const found = staff.find((s) => s.email === email);
        if (!found) throw new ToolError("no such staff member");
        return found;
      },
    },
  ];
}

export function itHelpdeskTools(): Tool[] {
  const tickets: { id: string; requester: string; summary: string; status: string }[] = [];
  return [
    {
      name: "create_ticket",
      description: "Opens an IT ticket. This changes state.",
      inputSchema: schema(["requester", "summary"], { requester: string, summary: string }),
      readOnly: false,
      run: (args) => {
        const requester = text(args, "requester");
        const summary = text(args, "summary");
        if (tickets.length >= MAX_TICKETS) throw new ToolError("ticket queue is full");
        const ticket = { id: `IT-${1000 + tickets.length}`, requester, summary, status: "open" };
        tickets.push(ticket);
        return ticket;
      },
    },
    {
      name: "get_ticket",
      description: "Returns a ticket by id.",
      inputSchema: schema(["id"], { id: string }),
      readOnly: true,
      run: (args) => {
        const id = text(args, "id");
        const found = tickets.find((t) => t.id === id);
        if (!found) throw new ToolError("no such ticket");
        return found;
      },
    },
  ];
}

export const ROOMS = ["Heron Hall", "Kestrel Room", "Wren Studio"];

export function roomBookingTools(): Tool[] {
  const bookings: { room: string; date: string; hour: number; bookedBy: string }[] = [];
  return [
    {
      name: "list_rooms",
      description: "Lists bookable rooms.",
      inputSchema: schema([], {}),
      readOnly: true,
      run: () => ROOMS,
    },
    {
      name: "book_room",
      description: "Books a room for one hour. This changes state.",
      inputSchema: schema(["room", "date", "hour", "bookedBy"], {
        room: string,
        date: string,
        hour: { type: "integer", minimum: 8, maximum: 17 },
        bookedBy: string,
      }),
      readOnly: false,
      run: (args) => {
        const room = text(args, "room");
        const date = text(args, "date");
        const bookedBy = text(args, "bookedBy");
        const hour = args.hour;
        if (!ROOMS.includes(room)) throw new ToolError("unknown room");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ToolError("date must be YYYY-MM-DD");
        if (!Number.isInteger(hour) || (hour as number) < 8 || (hour as number) > 17) {
          throw new ToolError("hour must be an integer from 8 to 17");
        }
        if (bookings.some((b) => b.room === room && b.date === date && b.hour === hour)) {
          throw new ToolError("room is already booked then");
        }
        if (bookings.length >= MAX_BOOKINGS) throw new ToolError("booking calendar is full");
        const booking = { room, date, hour: hour as number, bookedBy };
        bookings.push(booking);
        return booking;
      },
    },
  ];
}

export const mockTools = (org: Org): Record<string, Tool[]> => ({
  "staff-directory": staffDirectoryTools(org),
  "it-helpdesk": itHelpdeskTools(),
  "room-booking": roomBookingTools(),
});
