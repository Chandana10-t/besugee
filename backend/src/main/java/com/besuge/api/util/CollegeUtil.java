package com.besuge.api.util;

import java.util.Map;

public final class CollegeUtil {

    private static final Map<String, String> COLLEGE_ALIASES = Map.of(
        "vemana", "vemana institute of technology",
        "vemana institute of technology", "vemana institute of technology",
        "vemana college", "vemana institute of technology",
        "vemana it", "vemana institute of technology",
        "vemana inst of tech", "vemana institute of technology",
        "vkit", "vemana institute of technology"
    );

    private CollegeUtil() {}

    public static String normalizeCollegeKey(String collegeName) {
        if (collegeName == null) {
            return "";
        }
        String cleaned = collegeName.trim().toLowerCase().replaceAll("\\s+", " ");
        if (cleaned.isEmpty()) {
            return "";
        }
        return COLLEGE_ALIASES.getOrDefault(cleaned, cleaned);
    }

    public static boolean areSameCollege(String a, String b) {
        String keyA = normalizeCollegeKey(a);
        String keyB = normalizeCollegeKey(b);
        return !keyA.isEmpty() && keyA.equals(keyB);
    }

    public static String canonicalCollegeDisplay(String collegeName) {
        if (collegeName == null || collegeName.trim().isEmpty()) {
            return "Besuge Campus";
        }
        String key = normalizeCollegeKey(collegeName);
        if ("vemana institute of technology".equals(key)) {
            return "Vemana Institute of Technology";
        }
        return collegeName.trim();
    }
}
