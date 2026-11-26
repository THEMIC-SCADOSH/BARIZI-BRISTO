"""
meal_advisor.py - a multi-client meal recommendation engine.

What it does
  1. Keeps a profile for EVERY client (preferences, health, medication, budget...).
  2. Applies HARD safety filters first (allergies, diet/religion, medication clashes,
     condition limits). Unsafe foods are never recommended.
  3. Scores what is left on preferences, nutrition fit, budget, variety and the
     client's own past feedback, so advice improves the more a client uses it.
  4. Explains every recommendation and escalates high-risk clients to a professional.

IMPORTANT: the food table below is a SMALL SAMPLE with approximate values.
Replace it with a verified source (e.g. Kenya Food Composition Tables, USDA
FoodData Central) and have a registered dietitian review the rules before real use.
This is decision support, not medical advice.
"""
from __future__ import annotations
import json, random
from dataclasses import dataclass, field, asdict
from pathlib import Path

# --------------------------------------------------------------------------- foods
@dataclass
class Food:
    name: str
    meals: list            # breakfast / lunch / dinner / snack
    kcal: float
    protein: float         # grams per serving
    carbs: float
    fiber: float
    sugar: float
    sat_fat: float
    sodium: float          # mg
    potassium: float       # mg
    cost: int              # 1 cheap .. 3 expensive
    allergens: set = field(default_factory=set)   # milk, gluten, egg, fish, peanut, soy...
    tags: set = field(default_factory=set)        # vegan, vegetarian, halal, low_gi, high_vit_k, grapefruit...

def _f(name, meals, kcal, p, c, fib, sug, sat, na, k, cost, allergens="", tags=""):
    return Food(name, meals.split(), kcal, p, c, fib, sug, sat, na, k, cost,
                set(allergens.split()), set(tags.split()))

SAMPLE_FOODS = [
    _f("Oat porridge with banana", "breakfast", 280, 8, 52, 6, 12, 1, 90, 480, 1, "gluten", "vegan vegetarian halal low_gi"),
    _f("Boiled eggs and avocado", "breakfast", 310, 15, 8, 6, 1, 5, 140, 520, 2, "egg", "vegetarian halal gluten_free low_gi"),
    _f("Millet porridge", "breakfast", 220, 6, 44, 4, 4, 0.5, 40, 200, 1, "", "vegan vegetarian halal gluten_free"),
    _f("Chapati with tea and milk", "breakfast", 380, 9, 58, 3, 9, 4, 330, 250, 1, "gluten milk", "vegetarian halal"),
    _f("Mandazi (2)", "snack", 340, 5, 44, 1, 14, 6, 160, 90, 1, "gluten egg", "vegetarian halal"),
    _f("Ugali with sukuma wiki", "lunch dinner", 420, 11, 80, 9, 3, 1, 420, 780, 1, "", "vegan vegetarian halal gluten_free high_vit_k"),
    _f("Githeri (maize and beans)", "lunch dinner", 390, 17, 70, 15, 3, 1, 380, 900, 1, "", "vegan vegetarian halal gluten_free low_gi"),
    _f("Grilled tilapia, ugali and kachumbari", "lunch dinner", 520, 38, 62, 6, 5, 2, 480, 850, 2, "fish", "halal gluten_free"),
    _f("Chicken stew with brown rice", "lunch dinner", 560, 36, 66, 5, 6, 3, 620, 700, 2, "", "halal gluten_free"),
    _f("Beef stew with chapati", "lunch dinner", 640, 34, 60, 4, 4, 6, 780, 650, 3, "gluten", "halal"),
    _f("Lentil stew with brown rice", "lunch dinner", 450, 20, 76, 14, 4, 1, 300, 850, 1, "", "vegan vegetarian halal gluten_free low_gi"),
    _f("Matoke with beans", "lunch dinner", 430, 15, 85, 12, 8, 1, 250, 1100, 1, "", "vegan vegetarian halal gluten_free"),
    _f("Spinach and egg omelette", "breakfast lunch", 260, 16, 4, 2, 1, 5, 330, 450, 2, "egg", "vegetarian halal gluten_free high_vit_k low_gi"),
    _f("Tofu stir-fry with vegetables", "lunch dinner", 380, 22, 30, 7, 6, 1.5, 450, 600, 2, "soy", "vegan vegetarian halal gluten_free"),
    _f("Greek yoghurt with berries", "breakfast snack", 180, 14, 20, 3, 15, 2, 70, 300, 2, "milk", "vegetarian halal gluten_free"),
    _f("Roasted groundnuts (handful)", "snack", 170, 7, 5, 2, 1, 2, 5, 200, 1, "peanut", "vegan vegetarian halal gluten_free low_gi"),
    _f("Fresh fruit salad", "snack", 120, 2, 29, 4, 22, 0, 5, 400, 1, "", "vegan vegetarian halal gluten_free"),
    _f("Grapefruit and cottage cheese", "snack", 150, 14, 14, 2, 10, 1.5, 350, 300, 2, "milk", "vegetarian halal gluten_free grapefruit"),
    _f("Pork sausage and fried potatoes", "lunch dinner", 700, 24, 55, 4, 2, 11, 1300, 750, 2, "", "gluten_free"),
]

# --------------------------------------------------------------------------- clients
@dataclass
class Client:
    client_id: str
    name: str = ""
    age: int = 30
    sex: str = "female"              # "female" / "male" (used only for energy estimate)
    weight_kg: float = 65
    height_cm: float = 165
    activity: str = "light"          # sedentary / light / moderate / active
    goal: str = "maintain"           # lose / maintain / gain
    diet: str = "none"               # none / vegetarian / vegan / halal
    allergies: set = field(default_factory=set)
    conditions: set = field(default_factory=set)   # diabetes, hypertension, high_cholesterol, ckd, celiac
    medications: set = field(default_factory=set)  # warfarin, statin, ...
    likes: set = field(default_factory=set)        # food names or words, e.g. "beans"
    dislikes: set = field(default_factory=set)
    budget: int = 2                  # 1 low, 2 medium, 3 any
    pregnant: bool = False
    eating_disorder_history: bool = False
    feedback: dict = field(default_factory=dict)   # food name -> learned bonus/penalty
    history: list = field(default_factory=list)    # recently served foods

# --------------------------------------------------------------------------- rules
ACTIVITY = {"sedentary": 1.2, "light": 1.375, "moderate": 1.55, "active": 1.725}
MEAL_SHARE = {"breakfast": .25, "lunch": .35, "dinner": .30, "snack": .10}

# medication -> food tag to avoid (illustrative; verify with a pharmacist)
MED_AVOID = {"statin": "grapefruit", "maoi": "high_tyramine", "warfarin": "high_vit_k"}

# condition -> (nutrient, max per meal) hard limits (illustrative)
CONDITION_LIMITS = {
    "diabetes":         [("sugar", 12)],
    "hypertension":     [("sodium", 700)],
    "high_cholesterol": [("sat_fat", 5)],
    "ckd":              [("potassium", 600), ("sodium", 500)],
}
NUTRIENT = {"sugar": "sugar", "sodium": "sodium", "sat_fat": "sat_fat", "potassium": "potassium"}
DIET_TAG = {"vegetarian": "vegetarian", "vegan": "vegan", "halal": "halal"}

def daily_kcal(c: Client) -> float:
    """Mifflin-St Jeor x activity, adjusted by goal."""
    base = 10 * c.weight_kg + 6.25 * c.height_cm - 5 * c.age + (5 if c.sex == "male" else -161)
    kcal = base * ACTIVITY.get(c.activity, 1.375)
    return kcal * {"lose": 0.85, "gain": 1.12}.get(c.goal, 1.0)

def needs_professional(c: Client) -> list:
    """Situations where an app should not act alone."""
    flags = []
    if c.age < 18: flags.append("Under 18: needs guidance from a paediatric dietitian/doctor.")
    if c.pregnant: flags.append("Pregnancy: confirm dietary changes with a clinician.")
    if c.eating_disorder_history: flags.append("Eating-disorder history: no calorie targets or weight-loss plans; please involve a clinician.")
    if "ckd" in c.conditions: flags.append("Kidney disease: limits must be set by a renal dietitian.")
    if c.age >= 75 or len(c.conditions) >= 3: flags.append("Complex health picture: a dietitian should review this plan.")
    return flags

# --------------------------------------------------------------------------- safety
def is_safe(c: Client, f: Food):
    """Return (ok, reason_if_not). HARD filters - never overridden by preferences."""
    if c.allergies & f.allergens:
        return False, f"allergen: {', '.join(c.allergies & f.allergens)}"
    tag = DIET_TAG.get(c.diet)
    if tag and tag not in f.tags:
        return False, f"not {c.diet}"
    if "celiac" in c.conditions and "gluten_free" not in f.tags:
        return False, "contains gluten"
    for med in c.medications:
        t = MED_AVOID.get(med)
        if t and t in f.tags:
            return False, f"clashes with {med}"
    for cond in c.conditions:
        for nut, cap in CONDITION_LIMITS.get(cond, []):
            if getattr(f, NUTRIENT[nut]) > cap:
                return False, f"too high in {nut} for {cond}"
    if any(d.lower() in f.name.lower() for d in c.dislikes):
        return False, "disliked"
    return True, ""

# --------------------------------------------------------------------------- scoring
def score(c: Client, f: Food, meal: str, target_kcal: float) -> tuple:
    s, why = 0.0, []
    for l in c.likes:
        if l.lower() in f.name.lower():
            s += 2; why.append(f"you like {l}")
    s += c.feedback.get(f.name, 0.0)                      # learned from ratings
    if f.name in c.feedback and c.feedback[f.name] > 0: why.append("you rated it well before")
    if target_kcal:                                       # energy fit
        gap = abs(f.kcal - target_kcal) / target_kcal
        s += 2 - 4 * gap
        if gap < 0.15: why.append("right portion of energy for this meal")
    s += min(f.fiber, 10) * 0.15 + (f.protein * 0.05)
    if "diabetes" in c.conditions and "low_gi" in f.tags: s += 1.5; why.append("low glycaemic index")
    if c.goal == "gain": s += f.protein * 0.05
    if f.cost > c.budget: s -= 3; why.append("above your budget")
    elif f.cost <= c.budget: s += 0.3
    recent = c.history[-8:]
    if f.name in recent: s -= 2.5 * (1 + recent.count(f.name))   # variety
    return s, why

def recommend(c: Client, meal: str, n: int = 3, foods=SAMPLE_FOODS, seed=None):
    rng = random.Random(seed)
    show_numbers = not c.eating_disorder_history
    target = daily_kcal(c) * MEAL_SHARE[meal] if show_numbers else 0
    out = []
    for f in foods:
        if meal not in f.meals: continue
        ok, _ = is_safe(c, f)
        if not ok: continue
        s, why = score(c, f, meal, target)
        out.append((s + rng.uniform(0, .3), f, why))      # tiny jitter = variety
    out.sort(key=lambda x: -x[0])
    return [{"food": f.name, "score": round(s, 2), "why": why or ["balanced option for your profile"],
             "kcal": None if not show_numbers else f.kcal} for s, f, why in out[:n]]

def plan_day(c: Client, seed=None) -> dict:
    day = {}
    for meal in ("breakfast", "lunch", "snack", "dinner"):
        recs = recommend(c, meal, 1, seed=seed)
        if recs:
            day[meal] = recs[0]; c.history.append(recs[0]["food"])
        else:
            day[meal] = {"food": None, "why": ["no safe match in the food database - ask a dietitian"]}
    return day

# --------------------------------------------------------------------------- feedback
def record_feedback(c: Client, food: str, rating: int):
    """rating 1-5. Learns a bonus/penalty so later advice reflects real taste."""
    delta = (rating - 3) * 0.6
    c.feedback[food] = max(-4, min(4, c.feedback.get(food, 0) + delta))

# --------------------------------------------------------------------------- many clients
class ClientManager:
    """One JSON file per client, so every client keeps their own profile and history."""
    def __init__(self, folder="clients"):
        self.dir = Path(folder); self.dir.mkdir(exist_ok=True)

    def _path(self, cid): return self.dir / f"{cid}.json"

    def save(self, c: Client):
        d = asdict(c)
        for k, v in d.items():
            if isinstance(v, set): d[k] = sorted(v)
        self._path(c.client_id).write_text(json.dumps(d, indent=2))

    def load(self, cid) -> Client:
        d = json.loads(self._path(cid).read_text())
        for k in ("allergies", "conditions", "medications", "likes", "dislikes"):
            d[k] = set(d.get(k, []))
        return Client(**d)

    def all_ids(self): return sorted(p.stem for p in self.dir.glob("*.json"))

    def advise(self, cid, rating_updates=None):
        c = self.load(cid)
        for food, r in (rating_updates or {}).items(): record_feedback(c, food, r)
        result = {"client": c.name or cid, "flags": needs_professional(c), "plan": plan_day(c)}
        if not c.eating_disorder_history:
            result["daily_kcal_estimate"] = round(daily_kcal(c))
        self.save(c)
        return result

# --------------------------------------------------------------------------- demo / tests
if __name__ == "__main__":
    mgr = ClientManager("demo_clients")
    mgr.save(Client("c1", "Amina", 34, "female", 70, 165, "light", "lose", "halal",
                    allergies={"peanut"}, conditions={"diabetes"}, likes={"beans", "fish"}, budget=2))
    mgr.save(Client("c2", "Brian", 52, "male", 88, 178, "sedentary", "maintain", "none",
                    conditions={"hypertension", "high_cholesterol"}, medications={"warfarin"}, budget=1))
    mgr.save(Client("c3", "Wanjiru", 22, "female", 58, 160, "moderate", "maintain", "vegan",
                    eating_disorder_history=True))

    for cid in mgr.all_ids():
        print(json.dumps(mgr.advise(cid), indent=2))
    # a client rates a dish -> the next plan adapts
    mgr.advise("c1", {"Githeri (maize and beans)": 5})

    # safety checks
    a = mgr.load("c1")
    assert all("peanut" not in f.allergens for f in SAMPLE_FOODS if is_safe(a, f)[0])
    b = mgr.load("c2")
    assert not is_safe(b, SAMPLE_FOODS[5])[0]            # warfarin vs high vitamin K
    assert not is_safe(b, SAMPLE_FOODS[-1])[0]           # sodium / sat fat limits
    w = mgr.load("c3")
    assert recommend(w, "lunch")[0]["kcal"] is None      # no calorie numbers for ED history
    print("All safety checks passed.")
