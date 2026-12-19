import { TEMPLATE_HEADERS } from "../features/guests/guestCsv";

/**
 * Synthetic guest CSV for demos. Every name is generated from small lists of
 * common Indian first names and surnames; no real guest data. Deterministic:
 * the same seed always produces the same file.
 */

const FEMALE = ["Aanya", "Diya", "Ishita", "Kavya", "Meera", "Nisha", "Pooja", "Priya", "Riya", "Saanvi", "Sneha", "Tara", "Ananya", "Lakshmi", "Neha", "Radha", "Shreya", "Anjali", "Divya", "Isha", "Kiran", "Maya", "Sunita", "Usha", "Vidya", "Zoya", "Farah", "Simran", "Harpreet", "Gauri"];
const MALE = ["Aarav", "Arjun", "Dev", "Ishaan", "Kabir", "Krish", "Manav", "Nikhil", "Rahul", "Rohan", "Sahil", "Vikram", "Aditya", "Anil", "Deepak", "Gaurav", "Harsh", "Karan", "Mohan", "Naveen", "Pranav", "Raj", "Sanjay", "Suresh", "Varun", "Yash", "Imran", "Gurpreet", "Joseph", "Omkar"];
const SURNAMES = ["Sharma", "Mehta", "Iyer", "Reddy", "Patel", "Kapoor", "Singh", "Nair", "Gupta", "Joshi", "Rao", "Desai", "Bose", "Menon", "Chopra", "Malhotra", "Kulkarni", "Banerjee", "Pillai", "Saxena", "Agarwal", "Bhat", "Chatterjee", "Das", "Fernandes", "Khan", "Mishra", "Pandey", "Shetty", "Verma"];
const SIDES = [
  { side: "Bride", relations: ["Bride's family", "Bride's cousins", "Bride's aunts and uncles", "Bride's friends", "Bride's colleagues", "Bride's neighbours"] },
  { side: "Groom", relations: ["Groom's family", "Groom's cousins", "Groom's aunts and uncles", "Groom's friends", "Groom's colleagues", "Groom's neighbours"] },
];

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ (t + t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildDemoGuestCsvRows(targetGuests = 380, seed = 20261218): string[][] {
  const rand = mulberry32(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const rows: string[][] = [TEMPLATE_HEADERS];
  const usedFamilies = new Map<string, number>();
  let count = 0;

  while (count < targetGuests) {
    const surname = pick(SURNAMES);
    const n = (usedFamilies.get(surname) ?? 0) + 1;
    usedFamilies.set(surname, n);
    const familyGroupId = `${surname.toLowerCase()}-family${n > 1 ? `-${n}` : ""}`;
    const { relations } = pick(SIDES);
    const relationship = pick(relations);
    const friends = relationship.includes("friends") || relationship.includes("colleagues");
    const size = Math.min(targetGuests - count, friends ? 1 + Math.floor(rand() * 3) : 2 + Math.floor(rand() * 7));
    const familyDiet = rand() < 0.12 ? "jain" : rand() < 0.6 ? "vegetarian" : "non_vegetarian";
    const used = new Set<string>();

    for (let i = 0; i < size; i += 1) {
      const female = rand() < 0.5;
      let first = pick(female ? FEMALE : MALE);
      while (used.has(first)) first = pick(female ? FEMALE : MALE);
      used.add(first);
      const ageGroup = friends ? (rand() < 0.08 ? "elderly" : "adult") : i >= 2 && rand() < 0.35 ? "child" : i < 2 && rand() < 0.25 ? "elderly" : "adult";
      const diet = rand() < 0.06 ? "vegan" : familyDiet;
      const wheelchair = ageGroup === "elderly" && rand() < 0.12;
      const mobility = wheelchair || (ageGroup === "elderly" && rand() < 0.2);
      const genderCell = rand() < 0.03 ? "unspecified" : female ? "female" : "male";
      rows.push([
        `${first} ${surname}`,
        ageGroup,
        familyGroupId,
        relationship,
        diet,
        genderCell,
        mobility ? "yes" : "no",
        wheelchair ? "yes" : "no",
        wheelchair ? "Wheelchair user; needs step-free route" : "",
        rand() < 0.03 ? "yes" : "no",
        "",
      ]);
      count += 1;
    }
  }
  return rows;
}
