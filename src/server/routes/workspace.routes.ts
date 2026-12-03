import {Router} from "express";
import {z} from "zod";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import {authenticate} from "../middlewares/auth.middleware";
import {sendSuccess} from "../utils/response.util";
import {workspaceNotifications,markWorkspaceNotificationRead} from "../services/workspace.service";
import {assistantConfigured,answerWorkspaceQuestion} from "../services/assistant.service";
import {workspaceAnalytics} from "../services/workspaceAnalytics.service";
import {User} from "../models/user.model";
import {withoutBranchScope} from "../utils/branchScope";
import {eligiblePinnedNavigationIds,pinnedNavigationScopeKey,sanitizePinnedNavigationIds} from "../../lib/pinned-navigation";
import {PortalRole} from "../../lib/portal-navigation";
const router=Router();router.use(authenticate);
function pinnedPreferenceScope(actor:any){return pinnedNavigationScopeKey({role:actor.userType as PortalRole,schoolId:actor.schoolId,organizationId:actor.organizationId,branchId:actor.branchId});}
async function storedPinnedIds(actor:any,scopeKey:string){const user:any=await withoutBranchScope(()=>User.findById(actor.userId).select("+navigationPreferences").lean().exec());const saved=user?.navigationPreferences;return Array.isArray(saved?.[scopeKey])?saved[scopeKey]:Array.isArray(saved?.get?.(scopeKey))?saved.get(scopeKey):[];}
function pinnedAccess(actor:any){return {role:actor.userType as PortalRole,permissions:actor.permissions||[],plan:actor.plan,isOrganizationOwner:actor.isOrganizationOwner};}
router.get("/pinned-pages",async(req,res,next)=>{try{const actor=req.user!,scopeKey=pinnedPreferenceScope(actor),eligible=eligiblePinnedNavigationIds(pinnedAccess(actor)),items=sanitizePinnedNavigationIds(await storedPinnedIds(actor,scopeKey),eligible);return sendSuccess(res,{items});}catch(e){next(e);}});
router.put("/pinned-pages",async(req,res,next)=>{try{const input=z.object({items:z.array(z.string().min(2).max(100)).max(40)}).strict().parse(req.body);const actor=req.user!,scopeKey=pinnedPreferenceScope(actor),eligible=eligiblePinnedNavigationIds(pinnedAccess(actor)),unknown=input.items.find(id=>!eligible.includes(id));if(unknown)throw {statusCode:403,message:"One or more pages are no longer available to your account."};const items=sanitizePinnedNavigationIds(input.items,eligible);const field=`navigationPreferences.${scopeKey}`;const result:any=await withoutBranchScope(()=>User.updateOne({_id:actor.userId},{$set:{[field]:items}}).exec());if(!result.matchedCount)throw {statusCode:401,message:"Your user account is no longer available."};return sendSuccess(res,{items},"Pinned pages saved.");}catch(e){next(e);}});
router.get("/analytics",async(req,res,next)=>{try{return sendSuccess(res,await workspaceAnalytics(req.user!));}catch(e){next(e);}});
router.get("/notifications",async(req,res,next)=>{try{return sendSuccess(res,await workspaceNotifications(req.user!,req.query.studentId===undefined?undefined:z.string().regex(/^[a-f0-9]{24}$/i).parse(req.query.studentId)));}catch(e){next(e);}});
router.patch("/notifications/:id/read",async(req,res,next)=>{try{if(!mongoose.isValidObjectId(String(req.params.id).replace(/^announcement:/,"")))throw {statusCode:400,message:"Invalid notification."};return sendSuccess(res,await markWorkspaceNotificationRead(req.user!,String(req.params.id)));}catch(e){next(e);}});
router.get("/assistant/status",(_req,res)=>sendSuccess(res,{available:assistantConfigured()}));
router.post("/assistant",rateLimit({windowMs:15*60000,max:20,keyGenerator:req=>req.user!.userId,standardHeaders:true,legacyHeaders:false,message:{message:"Too many assistant questions. Please try again later."}}),async(req,res,next)=>{try{const input=z.object({message:z.string().trim().min(3).max(1200)}).strict().safeParse(req.body);if(!input.success)throw {statusCode:400,message:"Enter a question between 3 and 1200 characters."};return sendSuccess(res,await answerWorkspaceQuestion(req.user!,input.data.message));}catch(e){next(e);}});
export default router;

