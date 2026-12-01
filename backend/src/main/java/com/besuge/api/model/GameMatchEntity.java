package com.besuge.api.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "game_matches",
    indexes = {
        @Index(name = "idx_matches_game_score", columnList = "game_type, top_score")
    }
)
public class GameMatchEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "room_code", nullable = false, length = 16)
    private String roomCode;

    @Column(name = "game_type", nullable = false, length = 32)
    private String gameType;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "host_id", nullable = false, foreignKey = @ForeignKey(name = "fk_matches_host"))
    private UserEntity host;

    @Column(name = "winner_name", nullable = false, length = 64)
    private String winnerName;

    @Column(name = "player_count", nullable = false)
    private int playerCount;

    @Column(name = "top_score", nullable = false)
    private int topScore;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    protected void onCreate() {
        createdAt = Instant.now();
    }

    public Long getId() { return id; }
    public String getRoomCode() { return roomCode; }
    public void setRoomCode(String roomCode) { this.roomCode = roomCode; }
    public String getGameType() { return gameType; }
    public void setGameType(String gameType) { this.gameType = gameType; }
    public UserEntity getHost() { return host; }
    public void setHost(UserEntity host) { this.host = host; }
    public String getWinnerName() { return winnerName; }
    public void setWinnerName(String winnerName) { this.winnerName = winnerName; }
    public int getPlayerCount() { return playerCount; }
    public void setPlayerCount(int playerCount) { this.playerCount = playerCount; }
    public int getTopScore() { return topScore; }
    public void setTopScore(int topScore) { this.topScore = topScore; }
    public Instant getCreatedAt() { return createdAt; }
}
