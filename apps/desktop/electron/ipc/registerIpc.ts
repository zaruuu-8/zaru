import { promises as fs } from "node:fs";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { z } from "zod";
import {
  companionStateSchema,
  createConversationInputSchema,
  createMemoryInputSchema,
  exportArtifactInputSchema,
  memorySearchInputSchema,
  permissionResponseInputSchema,
  sendMessageInputSchema,
  runSkillInputSchema,
  macPermissionRequestSchema,
  createComputerPlanInputSchema,
  analyzeComputerInspectionInputSchema,
  executeComputerPlanInputSchema,
  createCodexTaskInputSchema,
  approveCodexTaskInputSchema,
  updateMemoryInputSchema,
  updateSettingsInputSchema,
  voiceTranscribeInputSchema
} from "@zaru/shared";
import type { LocalStore } from "../services/localStore.js";
import type { TelegramService } from "../services/telegram/telegramService.js";
import { ipcChannels } from "./channels.js";

const companionReportSchema = z.object({
  state: companionStateSchema,
  label: z.string().max(80).optional()
});

export function registerIpc(
  store: LocalStore,
  hooks: { showMainWindow: () => void; telegram: TelegramService }
): void {
  const telegram = hooks.telegram;
  ipcMain.handle(ipcChannels.telegramStatus, () => telegram.status());
  ipcMain.handle(ipcChannels.telegramSetToken, (_event, token: unknown) =>
    telegram.setToken(z.string().min(10).max(200).parse(token))
  );
  ipcMain.handle(ipcChannels.telegramDisconnect, () => telegram.disconnect());
  ipcMain.handle(ipcChannels.telegramPair, () => telegram.startPairing());
  ipcMain.handle(ipcChannels.telegramUnpair, () => telegram.unpair());
  ipcMain.handle(ipcChannels.telegramReconnect, () => telegram.reconnect());
  ipcMain.handle(ipcChannels.telegramBrief, (_event, kind: unknown, enabled: unknown) =>
    telegram.setBrief(z.enum(["morning", "evening", "weekly", "reminders"]).parse(kind), z.boolean().parse(enabled))
  );
  ipcMain.handle(ipcChannels.appVersion, () => app.getVersion());
  ipcMain.handle(ipcChannels.appCapabilities, () => store.getCapabilities());
  ipcMain.handle(ipcChannels.appToggleVisibility, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    window?.hide();
    return false;
  });
  ipcMain.handle(ipcChannels.appShow, () => hooks.showMainWindow());
  ipcMain.handle(ipcChannels.companionReport, (_event, input: unknown) => {
    const parsed = companionReportSchema.parse(input);
    store.reportCompanionState(parsed.state, parsed.label);
  });
  ipcMain.handle(ipcChannels.companionGreet, () => store.greet(true));
  ipcMain.handle(ipcChannels.speechVoices, () => store.listVoices());
  ipcMain.handle(ipcChannels.speechSay, (_event, text: unknown) =>
    store.speak(z.string().min(1).max(4000).parse(text))
  );
  ipcMain.handle(ipcChannels.speechStop, () => store.stopSpeaking());
  ipcMain.handle(ipcChannels.enginesStatus, (_event, force: unknown) =>
    store.getEngineStatuses(force === true)
  );
  ipcMain.handle(ipcChannels.enginesRouting, () => store.getRouting());
  ipcMain.handle(ipcChannels.enginesPreview, (_event, text: unknown) =>
    store.previewRoute(z.string().min(1).max(4000).parse(text))
  );
  ipcMain.handle(ipcChannels.contentStatus, () => store.getContentStatus());
  ipcMain.handle(ipcChannels.contentAddLink, (_event, input: unknown) => {
    const parsed = z.object({ source: z.string().url(), note: z.string().max(500).optional() }).parse(input);
    return store.addContentLink(parsed.source, parsed.note ?? "");
  });
  ipcMain.handle(ipcChannels.contentRun, (_event, input: unknown) => {
    const parsed = z
      .object({
        kind: z.enum(["analyze", "plan", "carousel", "study"]),
        idea: z.string().max(2000).optional(),
        channel: z.string().max(80).optional(),
        url: z.string().url().optional(),
        style: z.string().max(40).optional()
      })
      .parse(input);
    return store.startContentJob(parsed.kind, {
      ...(parsed.idea ? { idea: parsed.idea } : {}),
      ...(parsed.channel ? { channel: parsed.channel } : {}),
      ...(parsed.url ? { url: parsed.url } : {}),
      ...(parsed.style ? { style: parsed.style } : {})
    });
  });
  ipcMain.handle(ipcChannels.agentsList, () => store.listAgents());
  ipcMain.handle(ipcChannels.agentsRuns, () => store.listAgentRuns());
  ipcMain.handle(ipcChannels.agentsCreate, (_event, description: unknown) =>
    store.createAgent(z.string().min(10).max(4000).parse(description))
  );
  ipcMain.handle(ipcChannels.agentsRun, (_event, input: unknown) => {
    const parsed = z.object({ agent: z.string().min(1), task: z.string().min(3).max(8000) }).parse(input);
    return store.startAgentRun(parsed.agent, parsed.task);
  });
  ipcMain.handle(ipcChannels.missionSnapshot, () => store.getMissionControl());
  ipcMain.handle(ipcChannels.todaySnapshot, () => store.getToday());
  ipcMain.handle(ipcChannels.cleanupGet, () => store.getCleanup());
  ipcMain.handle(ipcChannels.cleanupScan, () => store.runCleanupScan());
  ipcMain.handle(ipcChannels.cleanupAction, (_event, input: unknown) => {
    const value = z.object({ id: z.string().max(40), action: z.enum(["trash", "tick", "pause", "dismiss"]) }).parse(input);
    return store.cleanupAction(value.id, value.action);
  });
  ipcMain.handle(ipcChannels.cleanupPreview, (_event, id: unknown) => store.cleanupPreview(z.string().max(40).parse(id)));
  ipcMain.handle(ipcChannels.cleanupUndo, () => store.cleanupUndo());
  const text = (max: number) => z.string().min(1).max(max);
  ipcMain.handle(ipcChannels.studyOverview, () => store.studyOverview());
  ipcMain.handle(ipcChannels.studySubject, (_event, name: unknown) => store.studySubject(text(300).parse(name)));
  ipcMain.handle(ipcChannels.studyTopic, (_event, rel: unknown) => store.studyTopic(text(1000).parse(rel)));
  ipcMain.handle(ipcChannels.studyReview, (_event, subject: unknown) => store.studyReview(z.string().max(300).optional().parse(subject ?? undefined)));
  ipcMain.handle(ipcChannels.studyGrade, (_event, input: unknown) => {
    const value = z.object({ id: text(40), grade: z.number().int().min(0).max(3) }).parse(input);
    return store.studyGrade(value.id, value.grade);
  });
  ipcMain.handle(ipcChannels.studyQuiz, (_event, input: unknown) => {
    const value = z.object({ subject: text(300), count: z.number().int().min(3).max(30).optional() }).parse(input);
    return store.studyQuiz(value.subject, value.count);
  });
  ipcMain.handle(ipcChannels.studyGenerateCards, (_event, rel: unknown) => store.studyGenerateCards(text(1000).parse(rel)));
  ipcMain.handle(ipcChannels.studyAddNotes, (_event, input: unknown) => {
    const value = z.object({ path: text(1000), raw: text(200_000) }).parse(input);
    return store.studyAddNotes(value.path, value.raw);
  });
  ipcMain.handle(ipcChannels.studyCreateSubject, (_event, name: unknown) => store.studyCreateSubject(text(120).parse(name)));
  ipcMain.handle(ipcChannels.studyCreateTopic, (_event, input: unknown) => {
    const value = z.object({ subject: text(300), title: text(160) }).parse(input);
    return store.studyCreateTopic(value.subject, value.title);
  });
  ipcMain.handle(ipcChannels.studyOpen, async (_event, rel: unknown) => {
    const file = await store.studyAbsolutePath(text(1000).parse(rel));
    await shell.openExternal(`obsidian://open?path=${encodeURIComponent(file)}`);
  });
  const appId = z.string().min(1).max(200);
  ipcMain.handle(ipcChannels.careerOverview, () => store.careerOverview());
  ipcMain.handle(ipcChannels.careerDetail, (_event, id: unknown) => store.careerDetail(appId.parse(id)));
  ipcMain.handle(ipcChannels.careerCreate, (_event, input: unknown) => {
    const value = z
      .object({
        title: text(200),
        org: z.string().max(200),
        url: z.string().url().max(2000).optional(),
        track: z.enum(["work", "research"]),
        notes: z.string().max(20_000).optional(),
        deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
      })
      .parse(input);
    return store.careerCreate({
      title: value.title,
      org: value.org,
      track: value.track,
      ...(value.url ? { url: value.url } : {}),
      ...(value.notes ? { notes: value.notes } : {}),
      ...(value.deadline ? { deadline: value.deadline } : {})
    });
  });
  ipcMain.handle(ipcChannels.careerFromCandidate, (_event, key: unknown) => store.careerFromCandidate(text(300).parse(key)));
  ipcMain.handle(ipcChannels.careerPrepare, (_event, id: unknown) => store.careerPrepare(appId.parse(id)));
  ipcMain.handle(ipcChannels.careerStatus, (_event, input: unknown) => {
    const value = z.object({ id: appId, status: z.enum(["found", "preparing", "ready", "sent", "interview", "rejected", "offer"]) }).parse(input);
    return store.careerSetStatus(value.id, value.status);
  });
  ipcMain.handle(ipcChannels.careerToggleTask, (_event, input: unknown) => {
    const value = z.object({ id: appId, index: z.number().int().min(0).max(200) }).parse(input);
    return store.careerToggleTask(value.id, value.index);
  });
  ipcMain.handle(ipcChannels.careerAddTask, (_event, input: unknown) => {
    const value = z.object({ id: appId, text: text(300) }).parse(input);
    return store.careerAddTask(value.id, value.text);
  });
  ipcMain.handle(ipcChannels.careerScan, () => store.startOpportunityScan("chat"));
  ipcMain.handle(ipcChannels.careerOpen, async (_event, input: unknown) => {
    const value = z.object({ id: appId, file: z.string().max(200).regex(/^[^/\\]+$/).optional(), how: z.enum(["obsidian", "system", "folder"]) }).parse(input);
    const target = await store.careerPath(value.id, value.file);
    if (value.how === "obsidian") await shell.openExternal(`obsidian://open?path=${encodeURIComponent(target)}`);
    else if (value.how === "folder") await shell.openPath(target);
    else await shell.openPath(target);
  });
  ipcMain.handle(ipcChannels.missionDecide, (_event, input: unknown) => {
    const parsed = z
      .object({
        kind: z.enum(["draft", "agentBranch", "codexTask", "computerPlan"]),
        id: z.string().min(1).max(500),
        approve: z.boolean()
      })
      .parse(input);
    return store.decideApproval(parsed.kind, parsed.id, parsed.approve);
  });
  ipcMain.handle(ipcChannels.nightStatus, () => store.getNightStatus());
  ipcMain.handle(ipcChannels.nightAdd, (_event, tasks: unknown) =>
    store.addNightTasks(z.array(z.string().min(1).max(500)).max(20).parse(tasks))
  );
  ipcMain.handle(ipcChannels.nightRun, async () => {
    await store.runNightShiftNow();
    return store.getNightStatus();
  });
  ipcMain.handle(ipcChannels.nightSchedule, (_event, enabled: unknown) =>
    store.setNightSchedule(z.boolean().parse(enabled))
  );
  ipcMain.handle(ipcChannels.settingsGet, () => store.getSettings());
  ipcMain.handle(ipcChannels.settingsUpdate, (_event, input: unknown) =>
    store.updateSettings(updateSettingsInputSchema.parse(input))
  );
  ipcMain.handle(ipcChannels.providersStatus, (_event, force: unknown) =>
    store.getProviderStatuses(force === true)
  );
  ipcMain.handle(ipcChannels.conversationsList, () => store.listConversations());
  ipcMain.handle(ipcChannels.conversationsCreate, (_event, input: unknown) =>
    store.createConversation(createConversationInputSchema.parse(input ?? {}))
  );
  ipcMain.handle(ipcChannels.conversationsRead, (_event, id: unknown) =>
    store.readConversation(String(id))
  );
  ipcMain.handle(ipcChannels.conversationsDelete, (_event, id: unknown) =>
    store.deleteConversation(String(id))
  );
  ipcMain.handle(ipcChannels.conversationsSend, (_event, input: unknown) => {
    const parsed = sendMessageInputSchema.parse(input);
    return store.sendMessage(
      parsed.conversationId,
      parsed.text,
      parsed.allowSensitiveContext,
      parsed.speak
    );
  });
  ipcMain.handle(ipcChannels.conversationsCancel, (_event, conversationId: unknown) =>
    store.cancelConversation(String(conversationId))
  );
  ipcMain.handle(ipcChannels.memorySearch, (_event, input: unknown) =>
    store.searchMemory(memorySearchInputSchema.parse(input))
  );
  ipcMain.handle(ipcChannels.memoryRead, (_event, path: unknown) => store.readMemory(String(path)));
  ipcMain.handle(ipcChannels.memoryCreate, (_event, input: unknown) =>
    store.createMemory(createMemoryInputSchema.parse(input))
  );
  ipcMain.handle(ipcChannels.memoryUpdate, (_event, input: unknown) =>
    store.updateMemory(updateMemoryInputSchema.parse(input))
  );
  ipcMain.handle(ipcChannels.memoryRemove, (_event, path: unknown) =>
    store.removeMemory(String(path))
  );
  ipcMain.handle(ipcChannels.vaultStatus, () => store.getVaultStatus());
  ipcMain.handle(ipcChannels.vaultSelect, async () => {
    const result = await dialog.showOpenDialog({
      title: "Connect an Obsidian Vault",
      properties: ["openDirectory"]
    });
    if (result.canceled || !result.filePaths[0]) return store.getVaultStatus();
    return store.connectVault(result.filePaths[0]);
  });
  ipcMain.handle(ipcChannels.vaultDisconnect, () => store.disconnectVault());
  ipcMain.handle(ipcChannels.projectsList, () => store.listProjects());
  ipcMain.handle(ipcChannels.projectsConnect, async () => {
    const result = await dialog.showOpenDialog({
      title: "Connect a project folder",
      message: "Zaru reads its structure, README and git history (never .env or code) and writes a project card.",
      properties: ["openDirectory"]
    });
    if (result.canceled || !result.filePaths[0]) return { projects: await store.listProjects() };
    return store.connectProjectFolder(result.filePaths[0]);
  });
  ipcMain.handle(ipcChannels.projectsRefresh, () => store.refreshAllProjects());
  ipcMain.handle(ipcChannels.importChatgpt, async () => {
    const result = await dialog.showOpenDialog({
      title: "Import a ChatGPT export",
      message: "The .zip from ChatGPT → Settings → Data controls → Export data.",
      properties: ["openFile"],
      filters: [{ name: "ChatGPT export", extensions: ["zip"] }]
    });
    if (result.canceled || !result.filePaths[0]) return {};
    return { message: await store.importChatgptZip(result.filePaths[0]) };
  });
  ipcMain.handle(ipcChannels.importAiSessions, async () => ({ message: await store.importAiSessionsNow() }));
  ipcMain.handle(ipcChannels.vaultReindex, () => store.reindexVault());
  ipcMain.handle(ipcChannels.vaultBackupStatus, () => store.vaultBackupInfo());
  ipcMain.handle(ipcChannels.vaultBackupNow, async () => {
    const message = await store.runVaultBackup({ manual: true });
    return { message, info: await store.vaultBackupInfo() };
  });
  ipcMain.handle(ipcChannels.vaultBackupOpen, async () => {
    const info = await store.vaultBackupInfo();
    await fs.mkdir(info.cloudDir, { recursive: true }).catch(() => undefined);
    await shell.openPath(info.cloudDir);
  });
  ipcMain.handle(ipcChannels.vaultOpenMemory, (_event, relativePath: unknown) =>
    store.openMemoryInObsidian(String(relativePath))
  );
  ipcMain.handle(ipcChannels.artifactsList, () => store.listArtifacts());
  ipcMain.handle(ipcChannels.artifactsRead, (_event, id: unknown) =>
    store.readArtifact(String(id))
  );
  ipcMain.handle(ipcChannels.artifactsExport, (_event, input: unknown) => {
    const parsed = exportArtifactInputSchema.parse(input);
    return store.exportArtifact(parsed.artifactId, parsed.format);
  });
  ipcMain.handle(ipcChannels.permissionsList, () => store.listPermissions());
  ipcMain.handle(ipcChannels.permissionsRespond, (_event, input: unknown) => {
    const parsed = permissionResponseInputSchema.parse(input);
    return store.respondToPermission(parsed.requestId, parsed.decision);
  });
  ipcMain.handle(ipcChannels.toolsList, () => store.listTools());
  ipcMain.handle(ipcChannels.activitiesList, () => store.listActivities());
  ipcMain.handle(ipcChannels.voiceTranscribe, async (_event, input: unknown) => {
    try {
      const value = await store.transcribeVoice(voiceTranscribeInputSchema.parse(input));
      return { ok: true as const, value };
    } catch (error) {
      return {
        ok: false as const,
        error: { message: error instanceof Error ? error.message : "Voice transcription failed." }
      };
    }
  });
  ipcMain.handle(ipcChannels.voiceStatus, () => store.getLocalVoiceStatus());
  ipcMain.handle(ipcChannels.voiceInstallModel, () => store.installLocalVoiceModel());
  ipcMain.handle(ipcChannels.skillsList, () => store.listSkills());
  ipcMain.handle(ipcChannels.skillsRuns, () => store.listSkillRuns());
  ipcMain.handle(ipcChannels.skillsRun, (_event, input: unknown) =>
    store.runSkill(runSkillInputSchema.parse(input))
  );
  ipcMain.handle(ipcChannels.skillsCancel, (_event, runId: unknown) =>
    store.cancelSkill(String(runId))
  );
  ipcMain.handle(ipcChannels.calendarToday, () => store.listCalendarEvents());
  ipcMain.handle(ipcChannels.macPermissions, () => store.getMacPermissions());
  ipcMain.handle(ipcChannels.macRequestPermission, (_event, input: unknown) => {
    const parsed = macPermissionRequestSchema.parse(input);
    return store.requestMacPermission(parsed.kind);
  });
  ipcMain.handle(ipcChannels.computerPlans, () => store.listComputerPlans());
  ipcMain.handle(ipcChannels.computerPlanCreate, (_event, input: unknown) => {
    const parsed = createComputerPlanInputSchema.parse(input);
    return store.createComputerPlan(parsed.goal);
  });
  ipcMain.handle(ipcChannels.computerInspect, () => store.inspectComputer());
  ipcMain.handle(ipcChannels.computerAnalyze, (_event, input: unknown) => {
    const parsed = analyzeComputerInspectionInputSchema.parse(input);
    return store.analyzeComputerInspection(parsed.question, parsed.approved);
  });
  ipcMain.handle(ipcChannels.computerPlanExecute, (_event, input: unknown) => {
    const parsed = executeComputerPlanInputSchema.parse(input);
    return store.executeComputerPlan(parsed.planId, parsed.approved);
  });
  ipcMain.handle(ipcChannels.codexRootsAdd, async () => {
    const result = await dialog.showOpenDialog({
      title: "Approve a Codex workspace",
      properties: ["openDirectory"]
    });
    if (result.canceled || !result.filePaths[0]) return store.getSettings();
    return store.addCodexRoot(result.filePaths[0]);
  });
  ipcMain.handle(ipcChannels.codexTasks, () => store.listCodexTasks());
  ipcMain.handle(ipcChannels.codexTaskCreate, (_event, input: unknown) => {
    const parsed = createCodexTaskInputSchema.parse(input);
    return store.createCodexTask(parsed.workspace, parsed.prompt);
  });
  ipcMain.handle(ipcChannels.codexTaskApprove, (_event, input: unknown) => {
    const parsed = approveCodexTaskInputSchema.parse(input);
    return store.approveCodexTask(parsed.taskId, parsed.approved);
  });
  ipcMain.handle(ipcChannels.codexTaskCancel, (_event, taskId: unknown) =>
    store.cancelCodexTask(String(taskId))
  );

  store.subscribe((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(ipcChannels.conversationsEvents, event);
    }
  });
}
