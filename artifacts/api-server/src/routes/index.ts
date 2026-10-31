import { Router, type IRouter } from "express";
import healthRouter from "./health";
import appsScriptRouter from "./apps-script";
import projectsRouter from "./projects";
import cookieParser from "cookie-parser";
import googleSessionRouter from "./google-session";
import { restoreGoogleSession } from "../lib/apps-script/google-session";

const router: IRouter = Router();

router.use(cookieParser());
router.use("/apps-script/session", googleSessionRouter);
router.use(restoreGoogleSession);
router.use(healthRouter);
router.use(appsScriptRouter);
router.use(projectsRouter);

export default router;
