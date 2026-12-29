import { groupTasks, type Profile } from "./taskGroups";
self.onmessage = (event: MessageEvent<Profile[]>) =>
  self.postMessage(groupTasks(event.data).slice(0, 6), { transfer: [] });
