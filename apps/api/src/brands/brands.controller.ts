import { Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import type { Brand, SessionUser } from "@crm/shared";
import { BrandsService, settingsPatchSchema } from "./brands.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";

const createSchema = z.object({ name: z.string().min(1).max(80), settings: settingsPatchSchema.optional() });
const patchSchema = z.object({ name: z.string().min(1).max(80).optional(), settings: settingsPatchSchema.optional() });
const cloneSchema = z.object({ name: z.string().min(1).max(80) });

@Controller("brands")
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get()
  list(@CurrentUser() user: SessionUser): Promise<Brand[]> {
    return this.brands.list(user);
  }

  @Post()
  @RequirePermission("brands.manage")
  create(@CurrentUser() user: SessionUser, @Body() body: unknown): Promise<Brand> {
    const b = parseBody(createSchema, body);
    return this.brands.create(user, b.name, b.settings as never);
  }

  @Patch(":id")
  @RequirePermission("settings.manage")
  update(@CurrentUser() user: SessionUser, @Param("id") id: string, @Body() body: unknown): Promise<Brand> {
    return this.brands.update(user, id, parseBody(patchSchema, body) as never);
  }

  @Post(":id/clone")
  @RequirePermission("brands.manage")
  clone(@CurrentUser() user: SessionUser, @Param("id") id: string, @Body() body: unknown): Promise<Brand> {
    return this.brands.clone(user, id, parseBody(cloneSchema, body).name);
  }
}
