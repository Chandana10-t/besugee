package com.besuge.api.controller;

import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.UserRepository;
import com.besuge.api.security.JwtService;
import com.besuge.api.service.CollegeConnectService;
import com.besuge.api.util.CollegeUtil;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class AuthController {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final CollegeConnectService collegeConnectService;

    public AuthController(
        UserRepository userRepository,
        PasswordEncoder passwordEncoder,
        JwtService jwtService,
        CollegeConnectService collegeConnectService
    ) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.collegeConnectService = collegeConnectService;
    }

    public record RegisterRequest(
        @NotBlank @Size(min = 2, max = 32) String username,
        @NotBlank @Email @Size(max = 254) String email,
        @NotBlank @Size(min = 6, max = 100) String password,
        @NotBlank @Size(min = 1, max = 64) String displayName,
        @NotBlank @Size(min = 2, max = 120) String collegeName,
        String department,
        String gradYear
    ) {}

    public record LoginRequest(
        @NotBlank @Email String email,
        @NotBlank String password
    ) {}

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "besuge-spring-boot-api");
    }

    @PostMapping("/auth/register")
    public ResponseEntity<?> register(@Valid @RequestBody RegisterRequest req) {
        String cleanEmail = req.email().trim().toLowerCase();
        String cleanUsername = req.username().trim().toLowerCase().replaceAll("[^a-z0-9_.]", "");
        if (cleanUsername.length() < 2) {
            return ResponseEntity.badRequest().body(Map.of("error", "Valid username is required."));
        }
        if (userRepository.existsByEmail(cleanEmail)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("error", "Email already registered."));
        }
        if (userRepository.existsByUsername(cleanUsername)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("error", "Username already taken."));
        }

        UserEntity user = new UserEntity();
        user.setUsername(cleanUsername);
        user.setEmail(cleanEmail);
        user.setPasswordHash(passwordEncoder.encode(req.password()));
        user.setDisplayName(req.displayName().trim());
        user.setCollegeName(CollegeUtil.canonicalCollegeDisplay(req.collegeName()));
        user.setDepartment(req.department() != null ? req.department().trim() : "");
        user.setGradYear(req.gradYear() != null ? req.gradYear().trim() : "");
        UserEntity saved = userRepository.save(user);
        saved = collegeConnectService.syncCollegeConnectionsAndGroups(saved);

        String token = jwtService.generateToken(saved.getId(), saved.getEmail(), saved.getUsername());
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
            "token", token,
            "user", toUserDto(saved)
        ));
    }

    @PostMapping("/auth/login")
    public ResponseEntity<?> login(@Valid @RequestBody LoginRequest req) {
        UserEntity user = userRepository.findByEmail(req.email().trim().toLowerCase()).orElse(null);
        if (user == null || !passwordEncoder.matches(req.password(), user.getPasswordHash())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Invalid email or password."));
        }
        user = collegeConnectService.syncCollegeConnectionsAndGroups(user);
        String token = jwtService.generateToken(user.getId(), user.getEmail(), user.getUsername());
        return ResponseEntity.ok(Map.of(
            "token", token,
            "user", toUserDto(user)
        ));
    }

    @GetMapping("/auth/me")
    public ResponseEntity<?> me(@AuthenticationPrincipal UserEntity currentUser) {
        if (currentUser == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Unauthorized"));
        }
        UserEntity synced = collegeConnectService.syncCollegeConnectionsAndGroups(currentUser);
        return ResponseEntity.ok(toUserDto(synced));
    }

    public static Map<String, Object> toUserDto(UserEntity u) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", u.getId());
        dto.put("username", u.getUsername());
        dto.put("displayName", u.getDisplayName());
        dto.put("avatarUrl", u.getAvatarUrl() != null ? u.getAvatarUrl() : "");
        dto.put("bio", u.getBio() != null ? u.getBio() : "");
        dto.put("collegeName", u.getCollegeName());
        dto.put("gradYear", u.getGradYear() != null ? u.getGradYear() : "");
        dto.put("department", u.getDepartment() != null ? u.getDepartment() : "");
        dto.put("mfaEnabled", u.isMfaEnabled());
        dto.put("isPublic", u.isPublic());
        dto.put("followersCount", u.getFollowersCount());
        dto.put("followingCount", u.getFollowingCount());
        dto.put("createdAt", u.getCreatedAt());
        return dto;
    }
}
