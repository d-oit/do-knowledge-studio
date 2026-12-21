/**
 * Skill validation constants shared by `dks` and the repo scripts
 * (plan 264 #27). The value lives in `skill-rules.json` so the TypeScript
 * consumers and `scripts/agent-surface.py` read one source instead of
 * repeating a literal; `tests/skill-description-budget.test.ts` proves the
 * Python validator agrees at the boundary.
 */
import rules from './skill-rules.json' with { type: 'json' }

/** Maximum characters in a portable SKILL.md `description`. */
export const SKILL_DESCRIPTION_MAX_CHARS: number = rules.descriptionMaxChars
