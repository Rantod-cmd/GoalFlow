import { api, apiText } from './api.ts';

// Saves text as a file through the browser's (or the desktop app's) download.
function saveFile(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Downloads everything the API stores for the user as one JSON file.
export async function downloadMyData() {
  const data = await api.get<unknown>('/v1/me/export');
  saveFile(
    `goalflow-export-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json',
    JSON.stringify(data, null, 2),
  );
}

// Downloads the plan and due dates as an iCal file, to import into a calendar app.
export async function downloadPlanIcs() {
  saveFile('goalflow-plan.ics', 'text/calendar', await apiText('/v1/calendar/plan.ics'));
}
