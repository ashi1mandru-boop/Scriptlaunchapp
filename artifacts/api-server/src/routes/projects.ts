import { Router, type Request, type Response } from "express";
import { GetProjectResponse, GetProjectVersionResponse, ListProjectsResponse, ReviewProjectVersionResponse, GetProjectAnalyticsResponse } from "@workspace/api-zod";
import { validateGoogleAccess } from "../lib/apps-script/deploy";
import { createReviewDraft } from "../lib/apps-script/review";
import { getOwnedHistory, getOwnedVersion, listOwnedProjects, ProjectError } from "../lib/projects";
import { analyticsRange, getOwnedProjectAnalytics } from "../lib/project-analytics";

const router = Router();
function endpoint(action: (owner: string, req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) { res.status(401).json({ error: "Connect Google to access your private projects." }); return; }
    let owner: string;
    try { owner = (await validateGoogleAccess(token)).owner; }
    catch { res.status(401).json({ error: "Google authorization expired or is invalid. Reconnect Google." }); return; }
    try { await action(owner, req, res); }
    catch (error) {
      req.log.warn("Project operation failed");
      res.status(error instanceof ProjectError ? error.status : 503).json({
        error: error instanceof ProjectError ? error.message : "Project storage is unavailable. Please retry; no success has been confirmed.",
      });
    }
  };
}
router.get("/projects", endpoint(async (owner, _req, res) => {
  res.json(ListProjectsResponse.parse(await listOwnedProjects(owner)));
}));
router.get("/projects/analytics", endpoint(async (owner, req, res) => {
  const range = analyticsRange(req.query.startDate, req.query.endDate, req.query.timeZone);
  res.json(GetProjectAnalyticsResponse.parse(await getOwnedProjectAnalytics(owner, range)));
}));
router.get("/projects/:projectId", endpoint(async (owner, req, res) => {
  res.json(GetProjectResponse.parse(await getOwnedHistory(owner, String(req.params.projectId))));
}));
router.get("/projects/:projectId/versions/:version", endpoint(async (owner, req, res) => {
  res.json(GetProjectVersionResponse.parse(await getOwnedVersion(owner, String(req.params.projectId), Number(req.params.version))));
}));
router.post("/projects/:projectId/versions/:version/review", endpoint(async (owner, req, res) => {
  const version = await getOwnedVersion(owner, String(req.params.projectId), Number(req.params.version));
  if (version.status !== "saved") throw new ProjectError(409, "This version was already submitted. Generate a new version to deploy changes.");
  res.json(ReviewProjectVersionResponse.parse(createReviewDraft(owner, {
    title: version.title, files: version.files, projectId: version.projectId, version: version.version,
    inputProcessing: version.inputProcessing, helpGuide: version.helpGuide, preparation: version.preparation,
  })));
}));
export default router;
