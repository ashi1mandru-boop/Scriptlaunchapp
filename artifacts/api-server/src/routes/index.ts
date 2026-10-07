import { Router, type IRouter } from "express";
import healthRouter from "./health";
import appsScriptRouter from "./apps-script";

const router: IRouter = Router();

router.use(healthRouter);
router.use(appsScriptRouter);

export default router;
