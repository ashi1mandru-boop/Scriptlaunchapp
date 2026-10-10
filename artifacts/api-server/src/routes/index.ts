import { Router, type IRouter } from "express";
import healthRouter from "./health";
import appsScriptRouter from "./apps-script";
import projectsRouter from "./projects";

const router: IRouter = Router();

router.use(healthRouter);
router.use(appsScriptRouter);
router.use(projectsRouter);

export default router;
