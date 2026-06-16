/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 *
 * JD -> skills extraction and post-interview evaluation, via Vertex generateJson.
 */
import { generateJson } from './vertexText.js';

const MODEL = process.env.EVALUATION_MODEL || 'gemini-2.5-flash';

// ---- JD -> skills --------------------------------------------------------

const SKILLS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    skills: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          weight: { type: 'NUMBER' },
          description: { type: 'STRING' },
        },
        required: ['name', 'weight'],
      },
    },
  },
  required: ['skills'],
};

export async function extractSkills({ jobDescription, role, roleType, interviewType, seniority }) {
  const system =
    'You are an expert technical recruiter. From a job description, identify the 4-8 most ' +
    'important competencies an interviewer should assess. Assign each a weight (0-1) reflecting ' +
    'its relative importance; weights should sum to roughly 1. Prefer concrete, assessable skills ' +
    'over vague traits. Return JSON only.';
  const user =
    `Role: ${role || '(unspecified)'}\nRole type: ${roleType || '(unspecified)'}\n` +
    `Interview type: ${interviewType}${seniority ? ` (${seniority})` : ''}\n\n` +
    `Job description:\n${jobDescription}`;

  const out = await generateJson({ model: MODEL, system, user, schema: SKILLS_SCHEMA, temperature: 0.3 });
  const raw = Array.isArray(out.skills) ? out.skills : [];
  const total = raw.reduce((a, s) => a + (Number(s.weight) || 0), 0) || 1;
  return {
    skills: raw.map((s, i) => ({
      id: `sk_${Date.now()}_${i}`,
      name: String(s.name || '').trim(),
      weight: Math.round(((Number(s.weight) || 0) / total) * 100) / 100,
      description: s.description ? String(s.description) : undefined,
    })).filter((s) => s.name),
  };
}

// ---- Evaluation ----------------------------------------------------------

const EVAL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    perSkill: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          skillId: { type: 'STRING' },
          skillName: { type: 'STRING' },
          score: { type: 'NUMBER' },
          rationale: { type: 'STRING' },
          evidence: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { quote: { type: 'STRING' }, offsetMs: { type: 'NUMBER' } },
              required: ['quote', 'offsetMs'],
            },
          },
        },
        required: ['skillId', 'score', 'rationale'],
      },
    },
    strengths: { type: 'ARRAY', items: { type: 'STRING' } },
    weaknesses: { type: 'ARRAY', items: { type: 'STRING' } },
    improvementAreas: { type: 'ARRAY', items: { type: 'STRING' } },
    highlights: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          offsetMs: { type: 'NUMBER' },
          label: { type: 'STRING' },
          sentiment: { type: 'STRING', enum: ['positive', 'negative', 'neutral'] },
        },
        required: ['offsetMs', 'label', 'sentiment'],
      },
    },
    flags: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['summary', 'perSkill', 'strengths', 'weaknesses', 'improvementAreas', 'highlights'],
};

function transcriptToText(transcript = []) {
  return transcript
    .map((m) => `[${Math.round((m.offsetMs || 0) / 1000)}s | ${(m.offsetMs || 0)}ms] ${m.role === 'model' ? 'INTERVIEWER' : 'CANDIDATE'}: ${m.text}`)
    .join('\n');
}

export async function evaluateSession(template, session) {
  const skills = template.skills || [];
  const system =
    'You are an impartial senior hiring evaluator. Score the CANDIDATE strictly on evidence in ' +
    'the transcript — never invent. Calibrate expectations to the seniority and interview type. ' +
    'For each skill, give a 0-100 score, a short rationale, and cite 1-3 candidate quotes WITH ' +
    'their offsetMs (copy the ms value from the transcript line you are quoting). Provide concise ' +
    'strengths, weaknesses, improvement areas, and 3-6 key-moment highlights with offsetMs. ' +
    'Return JSON only.';

  const user =
    `## Role\n${template.role}${template.roleType ? ` (${template.roleType})` : ''}\n` +
    `Interview type: ${template.interviewType}${template.seniority ? ` · seniority: ${template.seniority}` : ''}\n\n` +
    (template.jobDescription ? `## Job description\n${template.jobDescription}\n\n` : '') +
    `## Skills to assess (use these exact skillId values)\n` +
    skills.map((s) => `- ${s.id} :: ${s.name}${s.description ? ` — ${s.description}` : ''} (weight ${s.weight})`).join('\n') +
    `\n\n## Transcript (offsets are ms from the start of the recording)\n${transcriptToText(session.transcript)}`;

  const out = await generateJson({ model: MODEL, system, user, schema: EVAL_SCHEMA, temperature: 0.2 });

  // Deterministic weighted overall score from per-skill scores.
  const byId = new Map(skills.map((s) => [s.id, s]));
  const byName = new Map(skills.map((s) => [s.name.toLowerCase(), s]));
  let weightSum = 0;
  let acc = 0;
  for (const ps of out.perSkill || []) {
    const def = byId.get(ps.skillId) || byName.get(String(ps.skillName || '').toLowerCase());
    const w = def ? (def.weight || 0) : 0;
    const score = Math.max(0, Math.min(100, Number(ps.score) || 0));
    if (w > 0) { acc += score * w; weightSum += w; }
    if (def && !ps.skillName) ps.skillName = def.name;
  }
  const overallScore = weightSum > 0
    ? Math.round(acc / weightSum)
    : Math.round((out.perSkill || []).reduce((a, p) => a + (Number(p.score) || 0), 0) / Math.max(1, (out.perSkill || []).length));

  const threshold = typeof template.passThreshold === 'number' ? template.passThreshold : 65;
  const recommendation = overallScore >= threshold ? 'pass'
    : overallScore >= threshold - 12 ? 'borderline' : 'fail';

  return {
    overallScore,
    recommendation,
    summary: out.summary || '',
    perSkill: out.perSkill || [],
    strengths: out.strengths || [],
    weaknesses: out.weaknesses || [],
    improvementAreas: out.improvementAreas || [],
    highlights: out.highlights || [],
    flags: out.flags || [],
    model: MODEL,
    evaluatedAt: Date.now(),
  };
}
