/**
 * Starter interview templates. Pick one in the dashboard to pre-fill the editor
 * instead of building from scratch. Weights within each preset sum to ~1.
 */
import type { InterviewType, Seniority, Skill } from '../types/interview';

export interface Preset {
  key: string;
  icon: string;
  category: string;
  title: string;
  role: string;
  roleType: string;
  interviewType: InterviewType;
  seniority?: Seniority;
  targetDurationMin: number;
  skills: Array<Omit<Skill, 'id'>>;
  extraInstructions?: string;
}

export const PRESETS: Preset[] = [
  {
    key: 'frontend-engineer', icon: '🖥️', category: 'Engineering',
    title: 'Frontend Engineer', role: 'Frontend Engineer', roleType: 'Engineering',
    interviewType: 'technical', seniority: 'mid', targetDurationMin: 20,
    skills: [
      { name: 'JavaScript / TypeScript', weight: 0.25 },
      { name: 'React & component design', weight: 0.25 },
      { name: 'CSS & responsive layout', weight: 0.15 },
      { name: 'Web performance & accessibility', weight: 0.15 },
      { name: 'Problem solving', weight: 0.2 },
    ],
  },
  {
    key: 'backend-engineer', icon: '🛠️', category: 'Engineering',
    title: 'Backend Engineer', role: 'Backend Engineer', roleType: 'Engineering',
    interviewType: 'technical', seniority: 'senior', targetDurationMin: 25,
    skills: [
      { name: 'API & system design', weight: 0.3 },
      { name: 'Databases & data modeling', weight: 0.2 },
      { name: 'Concurrency & performance', weight: 0.15 },
      { name: 'Testing & reliability', weight: 0.15 },
      { name: 'Problem solving', weight: 0.2 },
    ],
  },
  {
    key: 'fullstack-engineer', icon: '🧩', category: 'Engineering',
    title: 'Full-stack Engineer', role: 'Full-stack Engineer', roleType: 'Engineering',
    interviewType: 'mixed', seniority: 'mid', targetDurationMin: 25,
    skills: [
      { name: 'Frontend fundamentals', weight: 0.2 },
      { name: 'Backend & APIs', weight: 0.25 },
      { name: 'System design', weight: 0.2 },
      { name: 'Ownership & collaboration', weight: 0.15 },
      { name: 'Problem solving', weight: 0.2 },
    ],
  },
  {
    key: 'data-scientist', icon: '📊', category: 'Data & AI',
    title: 'Data Scientist', role: 'Data Scientist', roleType: 'Data & AI',
    interviewType: 'technical', seniority: 'mid', targetDurationMin: 25,
    skills: [
      { name: 'Statistics & experimentation', weight: 0.25 },
      { name: 'Machine learning', weight: 0.25 },
      { name: 'Python / SQL', weight: 0.2 },
      { name: 'Communicating insights', weight: 0.15 },
      { name: 'Business sense', weight: 0.15 },
    ],
  },
  {
    key: 'devops-sre', icon: '☁️', category: 'Engineering',
    title: 'DevOps / SRE', role: 'DevOps Engineer', roleType: 'Infrastructure',
    interviewType: 'technical', seniority: 'senior', targetDurationMin: 25,
    skills: [
      { name: 'CI/CD & automation', weight: 0.25 },
      { name: 'Cloud & infrastructure', weight: 0.25 },
      { name: 'Observability & incident response', weight: 0.2 },
      { name: 'Security basics', weight: 0.15 },
      { name: 'Problem solving', weight: 0.15 },
    ],
  },
  {
    key: 'product-manager', icon: '🚀', category: 'Product',
    title: 'Product Manager', role: 'Product Manager', roleType: 'Product',
    interviewType: 'mixed', seniority: 'mid', targetDurationMin: 25,
    skills: [
      { name: 'Product sense & prioritization', weight: 0.25 },
      { name: 'Analytical & metrics thinking', weight: 0.2 },
      { name: 'Stakeholder communication', weight: 0.2 },
      { name: 'Execution & delivery', weight: 0.15 },
      { name: 'Customer empathy', weight: 0.2 },
    ],
  },
  {
    key: 'ux-designer', icon: '🎨', category: 'Design',
    title: 'UX / Product Designer', role: 'Product Designer', roleType: 'Design',
    interviewType: 'mixed', seniority: 'mid', targetDurationMin: 20,
    skills: [
      { name: 'User-centered design process', weight: 0.25 },
      { name: 'Interaction & visual design', weight: 0.2 },
      { name: 'Research & validation', weight: 0.2 },
      { name: 'Communication & critique', weight: 0.2 },
      { name: 'Collaboration with engineering', weight: 0.15 },
    ],
  },
  {
    key: 'account-executive', icon: '💼', category: 'Sales',
    title: 'Sales / Account Executive', role: 'Account Executive', roleType: 'Sales',
    interviewType: 'behavioral', targetDurationMin: 20,
    skills: [
      { name: 'Selling & persuasion', weight: 0.3 },
      { name: 'Communication & rapport', weight: 0.25 },
      { name: 'Discovery & qualification', weight: 0.2 },
      { name: 'Resilience & drive', weight: 0.15 },
      { name: 'Pipeline & organization', weight: 0.1 },
    ],
    extraInstructions: 'Include a short role-play: ask the candidate to pitch a product or handle an objection.',
  },
  {
    key: 'customer-support', icon: '🎧', category: 'Support',
    title: 'Customer Support', role: 'Customer Support Specialist', roleType: 'Support',
    interviewType: 'behavioral', targetDurationMin: 18,
    skills: [
      { name: 'Communication & empathy', weight: 0.3 },
      { name: 'Problem solving', weight: 0.25 },
      { name: 'Patience under pressure', weight: 0.2 },
      { name: 'Product/technical aptitude', weight: 0.15 },
      { name: 'Process adherence', weight: 0.1 },
    ],
  },
  {
    key: 'marketing-manager', icon: '📣', category: 'Marketing',
    title: 'Marketing Manager', role: 'Marketing Manager', roleType: 'Marketing',
    interviewType: 'mixed', seniority: 'mid', targetDurationMin: 20,
    skills: [
      { name: 'Marketing strategy', weight: 0.25 },
      { name: 'Content & messaging', weight: 0.2 },
      { name: 'Analytics & growth', weight: 0.2 },
      { name: 'Communication', weight: 0.2 },
      { name: 'Project management', weight: 0.15 },
    ],
  },
  {
    key: 'teacher-trainer', icon: '🎓', category: 'Education',
    title: 'Teacher / Trainer', role: 'Teacher', roleType: 'Education',
    interviewType: 'behavioral', targetDurationMin: 20,
    skills: [
      { name: 'Communication & clarity', weight: 0.3 },
      { name: 'Subject knowledge', weight: 0.2 },
      { name: 'Engagement & empathy', weight: 0.2 },
      { name: 'Classroom/learner management', weight: 0.15 },
      { name: 'Adaptability', weight: 0.15 },
    ],
  },
  {
    key: 'general-screen', icon: '✨', category: 'General',
    title: 'General Behavioral Screen', role: 'General Candidate', roleType: 'General',
    interviewType: 'behavioral', targetDurationMin: 15,
    skills: [
      { name: 'Communication', weight: 0.3 },
      { name: 'Motivation & fit', weight: 0.25 },
      { name: 'Teamwork', weight: 0.2 },
      { name: 'Problem solving', weight: 0.25 },
    ],
  },
];

/** Convert a preset into editable Skill[] (adds ids). */
export function presetSkills(p: Preset): Skill[] {
  return p.skills.map((s, i) => ({ id: `sk_${p.key}_${i}`, name: s.name, weight: s.weight, description: s.description }));
}
