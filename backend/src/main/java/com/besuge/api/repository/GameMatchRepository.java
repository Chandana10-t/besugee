package com.besuge.api.repository;

import com.besuge.api.model.GameMatchEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface GameMatchRepository extends JpaRepository<GameMatchEntity, Long> {
    List<GameMatchEntity> findTop50ByOrderByCreatedAtDesc();
    List<GameMatchEntity> findTop25ByGameTypeOrderByTopScoreDesc(String gameType);
}
