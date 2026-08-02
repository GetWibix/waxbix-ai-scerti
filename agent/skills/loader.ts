import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface Skill {
  name: string;
  description: string | undefined;
  tools: string[];
  instructions: string;
  thresholds?: Record<string, string>;
  filePath: string;
}

export class SkillLoader {
  private skillsDir: string;

  constructor(skillsDir?: string) {
    this.skillsDir = skillsDir || import.meta.dirname;
  }

  loadAll(): Skill[] {
    try {
      const files = readdirSync(this.skillsDir).filter((f) => f.endsWith(".skill.md"));
      return files.map((f) => this.parseSkillFile(join(this.skillsDir, f)));
    } catch (err) {
      console.warn("[skills] No skills directory found:", this.skillsDir);
      return [];
    }
  }

  loadByName(name: string): Skill | undefined {
    return this.loadAll().find((s) => s.name.toLowerCase() === name.toLowerCase());
  }

  private parseSkillFile(filePath: string): Skill {
    const content = readFileSync(filePath, "utf-8");
    const lines = content.split("\n");

    const name = this.extractHeading(lines) || "Unnamed Skill";
    const description = this.extractSection(lines, "Description");
    const tools = this.extractTools(lines);
    const instructions = this.extractSection(lines, "Instructions") || "";
    const thresholds = this.extractThresholds(lines);

    return { name, description, tools, instructions, thresholds, filePath };
  }

  private extractHeading(lines: string[]): string | undefined {
    const line = lines.find((l) => l.startsWith("# "));
    return line?.replace("# ", "").trim();
  }

  private extractSection(lines: string[], section: string): string | undefined {
    const startIdx = lines.findIndex((l) => l.startsWith(`## ${section}`));
    if (startIdx === -1) return undefined;

    const sectionLines: string[] = [];
    for (let i = startIdx + 1; i < lines.length; i++) {
      if (lines[i].startsWith("## ")) break;
      if (lines[i] && !lines[i].startsWith("- `")) {
        sectionLines.push(lines[i]);
      }
    }
    return sectionLines.join("\n").trim() || undefined;
  }

  private extractTools(lines: string[]): string[] {
    return lines
      .filter((l) => l.startsWith("- `"))
      .map((l) => {
        const match = l.match(/`(\w+)\(/);
        return match ? match[1] : "";
      })
      .filter(Boolean);
  }

  private extractThresholds(lines: string[]): Record<string, string> | undefined {
    const startIdx = lines.findIndex((l) => l.startsWith("## Thresholds"));
    if (startIdx === -1) return undefined;

    const thresholds: Record<string, string> = {};
    for (let i = startIdx + 1; i < lines.length; i++) {
      if (lines[i].startsWith("## ")) break;
      const match = lines[i].match(/^- (.+?): (.+)$/);
      if (match) {
        thresholds[match[1]] = match[2];
      }
    }
    return Object.keys(thresholds).length > 0 ? thresholds : undefined;
  }
}
