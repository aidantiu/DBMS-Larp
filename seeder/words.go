package main

// gameWords seeds the vocabulary and names with real champion and pro team
// names, as text only (spec "Leaderboard data"). Lowercase, single words.
var gameWords = []string{
	"ahri", "akali", "alistar", "amumu", "anivia", "annie", "ashe", "azir", "bard", "blitzcrank",
	"brand", "braum", "caitlyn", "camille", "cassiopeia", "corki", "darius", "diana", "draven", "ekko",
	"elise", "evelynn", "ezreal", "fiora", "fizz", "galio", "gangplank", "garen", "gnar", "gragas",
	"graves", "gwen", "hecarim", "heimerdinger", "illaoi", "irelia", "ivern", "janna", "jax", "jayce",
	"jhin", "jinx", "kalista", "karma", "karthus", "kassadin", "katarina", "kayle", "kayn", "kennen",
	"kindred", "kled", "leblanc", "leona", "lillia", "lissandra", "lucian", "lulu", "lux", "malphite",
	"malzahar", "maokai", "milio", "morgana", "nami", "nasus", "nautilus", "neeko", "nidalee", "nocturne",
	"olaf", "orianna", "ornn", "pantheon", "poppy", "pyke", "qiyana", "quinn", "rakan", "rammus",
	"renekton", "rengar", "riven", "rumble", "ryze", "samira", "sejuani", "senna", "seraphine", "sett",
	"shen", "shyvana", "singed", "sion", "sivir", "skarner", "sona", "soraka", "swain", "sylas",
	"syndra", "taliyah", "talon", "taric", "teemo", "thresh", "tristana", "trundle", "tryndamere", "twitch",
	"udyr", "urgot", "varus", "vayne", "veigar", "vex", "viego", "viktor", "vladimir", "volibear",
	"warwick", "xayah", "xerath", "yasuo", "yone", "yorick", "yuumi", "zac", "zed", "zeri",
	"ziggs", "zilean", "zoe", "zyra", "baron", "dragon", "herald", "nexus", "inhib", "tower",
	"gank", "jungle", "mid", "top", "bot", "support", "carry", "draft", "ban", "pick",
	"scrim", "patch", "nerf", "buff", "meta", "teamfight", "split", "push", "ward", "vision",
	"t1", "geng", "hle", "dk", "kt", "g2", "fnatic", "mad", "vitality", "heretics",
	"bilibili", "jdg", "blg", "tes", "lng", "weibo", "edg", "rng", "cloud9", "liquid",
	"flyquest", "nrg", "dignitas", "shopify", "psg", "gam", "talon", "drx", "nongshim", "kwangdong",
}

var communityKinds = []string{"Guild", "Clan", "Academy", "Scrim League", "Fan Club", "Ladder", "Collective", "Squad"}
