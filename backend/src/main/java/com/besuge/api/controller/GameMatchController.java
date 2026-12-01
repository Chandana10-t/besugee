package com.besuge.api.controller;

import com.besuge.api.model.GameMatchEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.GameMatchRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/games/matches")
public class GameMatchController {

    private final GameMatchRepository matchRepository;

    public GameMatchController(GameMatchRepository matchRepository) {
        this.matchRepository = matchRepository;
    }

    public record RecordMatchRequest(
        @NotBlank @Size(max = 16) String roomCode,
        @NotBlank @Size(max = 32) String gameType,
        @NotBlank @Size(max = 64) String winnerName,
        @Min(1) @Max(5) int playerCount,
        @Min(0) int topScore
    ) {}

    @GetMapping
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listMatches(@RequestParam(required = false) String gameType) {
        List<GameMatchEntity> list = (gameType != null && !gameType.isBlank())
            ? matchRepository.findTop25ByGameTypeOrderByTopScoreDesc(gameType.trim())
            : matchRepository.findTop50ByOrderByCreatedAtDesc();

        return list.stream().map(this::toMatchDto).toList();
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> recordMatch(
        @Valid @RequestBody RecordMatchRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        GameMatchEntity match = new GameMatchEntity();
        match.setHost(currentUser);
        match.setRoomCode(req.roomCode().trim().toUpperCase());
        match.setGameType(req.gameType().trim());
        match.setWinnerName(req.winnerName().trim());
        match.setPlayerCount(req.playerCount());
        match.setTopScore(req.topScore());
        GameMatchEntity saved = matchRepository.save(match);
        return ResponseEntity.status(HttpStatus.CREATED).body(toMatchDto(saved));
    }

    private Map<String, Object> toMatchDto(GameMatchEntity m) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", m.getId());
        dto.put("roomCode", m.getRoomCode());
        dto.put("gameType", m.getGameType());
        dto.put("hostId", m.getHost().getId());
        dto.put("winnerName", m.getWinnerName());
        dto.put("playerCount", m.getPlayerCount());
        dto.put("topScore", m.getTopScore());
        dto.put("createdAt", m.getCreatedAt());
        return dto;
    }
}
