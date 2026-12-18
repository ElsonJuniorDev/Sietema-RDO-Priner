import express from "express";
import { createAuthMiddleware } from "./auth.js";
import { createAuthRouter } from "./authRoutes.js";
import { createConvitesPublicRouter } from "./usuariosConvites.js";
import { createAdminRouter, exigirAdministrador } from "./cadastrosAdmin.js";
import { autenticar } from "./authTest.js";
import { errorHandler } from "./httpErrors.js";
import { createRdoRouter } from "./rdoRoutes.js";
import { createRdoStore } from "./rdoStore.js";
export function createApp(store=createRdoStore(),databasePool=null){const app=express();app.disable("x-powered-by");app.use(express.json({limit:"100kb"}));app.get("/api/health",(_req,res)=>res.json({status:"ok"}));app.get("/api/health/database",async(_req,res)=>{if(!databasePool)return res.status(503).json({status:"error",database:"not_configured"});try{await databasePool.query("SELECT 1");return res.json({status:"ok",database:"connected"});}catch{return res.status(503).json({status:"error",database:"unavailable"});}});if(databasePool){const auth=createAuthMiddleware(databasePool);app.use("/api/auth",createAuthRouter(databasePool,auth));app.use("/api/convites",createConvitesPublicRouter(databasePool));app.use("/api/admin",auth,exigirAdministrador,createAdminRouter(databasePool));app.use("/api/rdos",auth,createRdoRouter(store,databasePool));}else app.use("/api/rdos",autenticar,createRdoRouter(store,null));app.use(errorHandler);return app;}
